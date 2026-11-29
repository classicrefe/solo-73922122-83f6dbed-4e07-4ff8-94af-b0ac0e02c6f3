import { Frac } from './fraction';
import { AppState, beltLabel } from './model';
import { computeRatios } from './solver';

/**
 * 可开关的负载校核（只校核手轮带动的那一组轴）。
 *
 * 折算规则（全部精确分数，折算到手轮轴上）：
 *   轴 i 的阻力矩需求  d_i = r_i · L_i      （r_i = 该轴相对手轮的速比，r_手轮 = 1）
 *   带 j 的通过能力    c_j = r_a · C_j      （C_j = 该带 A 端能传递的最大转矩）
 * 带可向任一端传力，故容量不带方向；手轮是唯一力源。
 *
 * 可行性判据（流网络最小割）：手轮能同时供足每根从动轴，当且仅当对从动轴的
 * 任意一组 Y，都有  Σ_{i∈Y} d_i ≤ Σ_{跨过 Y 边界的带} c_j。
 * 于是「缺额最大的一组」就是使  组内总阻力 − 跨组各带上限之和  最大的 Y。
 */
export type LoadCheckResult =
  | { kind: 'off' }
  | { kind: 'conflict'; reason: string }
  | {
      kind: 'missing';
      /** 缺 A 端上限的已挂带：在 state.belts 中的下标与标签 */
      belts: { index: number; label: string }[];
      reason: string;
    }
  | {
      kind: 'ok';
      /** 折算到手轮的总阻力矩需求（含手轮自身阻力） */
      total: Frac;
      demands: { shaft: number; demand: Frac }[];
      capacities: { belt: number; capacity: Frac }[];
    }
  | {
      kind: 'short';
      total: Frac;
      /** 最大缺额 = 组内总阻力 − 跨组各带上限之和（正数） */
      deficit: Frac;
      /** 缺额最大的一组从动轴（轴号 0 起，升序） */
      group: number[];
      groupDemand: Frac;
      crossing: { belt: number; capacity: Frac }[];
      reason: string;
    };

export function checkLoad(state: AppState): LoadCheckResult {
  if (!state.loadCheck) return { kind: 'off' };

  const { n, hand, belts, load } = state;
  const { r, error } = computeRatios(n, hand, belts);
  if (error) {
    return { kind: 'conflict', reason: `已挂带传动冲突，无法校核：${error}` };
  }

  // 手轮组（与手轮同组的轴，含手轮自身）；只校核这部分
  const group = r.map((ri, i) => (ri !== null ? i : -1)).filter((i) => i >= 0);
  const driven = group.filter((i) => i !== hand);

  // 组内有已挂带没填 A 端上限 → 暂停转动，提示补填
  const missing: { index: number; label: string }[] = [];
  belts.forEach((b, j) => {
    // 带连着的两轴必同属一组或同属组外；r[b.a] 非 null 即整条带在手轮组里
    if (r[b.a] !== null && b.limit === null) {
      missing.push({ index: j, label: `带${j + 1}（${beltLabel(b)}）` });
    }
  });
  if (missing.length > 0) {
    return {
      kind: 'missing',
      belts: missing,
      reason:
        `负载校核已开启，但手轮组内还有 ${missing.length} 条已挂带没填 A 端能传递的最大转矩：` +
        `${missing.map((m) => m.label).join('、')}。请补填（可填 0 或非负分数）后再试转。`,
    };
  }

  // 各轴折算到手轮的阻力矩需求
  const demand: Frac[] = new Array<Frac>(n);
  let total = Frac.zero();
  for (const i of group) {
    const d = r[i]!.mul(load[i]);
    demand[i] = d;
    total = total.add(d);
  }

  // 各带折算到手轮的通过能力（只有手轮组内的带参与传力）
  const cap: (Frac | null)[] = belts.map((b) =>
    r[b.a] !== null ? r[b.a]!.mul(b.limit!) : null,
  );

  const demands = group.map((shaft) => ({ shaft, demand: demand[shaft] }));
  const capacities = cap
    .map((capacity, belt) => (capacity === null ? null : { belt, capacity }))
    .filter((x): x is { belt: number; capacity: Frac } => x !== null);

  // 枚举从动轴的每个子集 Y，求 缺额(Y) = Σ需求(Y) − Σ跨 Y 边界的带容量
  // 至多 5 根从动轴（轴数上限 6 且手轮除外），2^5 = 32 次枚举，全部 bigint 精确运算
  let best: { deficit: Frac; group: number[]; groupDemand: Frac; crossing: { belt: number; capacity: Frac }[] } | null = null;
  const k = driven.length;
  for (let mask = 0; mask < 1 << k; mask++) {
    const members: number[] = [];
    const inY = new Array<boolean>(n).fill(false);
    let groupDemand = Frac.zero();
    for (let t = 0; t < k; t++) {
      if (mask & (1 << t)) {
        const i = driven[t];
        inY[i] = true;
        members.push(i);
        groupDemand = groupDemand.add(demand[i]);
      }
    }
    const crossing: { belt: number; capacity: Frac }[] = [];
    let crossSum = Frac.zero();
    belts.forEach((b, j) => {
      if (cap[j] === null) return;
      if (inY[b.a] !== inY[b.b]) {
        crossing.push({ belt: j, capacity: cap[j]! });
        crossSum = crossSum.add(cap[j]!);
      }
    });
    const deficit = groupDemand.sub(crossSum);
    // 平局时优先报告非空组（空集缺额恒为 0，没有指导意义）
    if (
      best === null ||
      deficit.cmp(best.deficit) > 0 ||
      (deficit.cmp(best.deficit) === 0 && best.group.length === 0 && members.length > 0)
    ) {
      best = { deficit, group: members, groupDemand, crossing };
    }
  }

  if (best !== null && best.deficit.sign() > 0) {
    const shaftNames = best.group.map((i) => `轴${i + 1}`).join('、');
    const capText =
      best.crossing.length > 0
        ? best.crossing.map((c) => `带${c.belt + 1} 折算上限 ${c.capacity}`).join('、')
        : '该组没有任何带与组外相连，跨组上限之和为 0';
    return {
      kind: 'short',
      total,
      deficit: best.deficit,
      group: best.group,
      groupDemand: best.groupDemand,
      crossing: best.crossing,
      reason:
        `负载校核不通过，手轮供力不足。缺额最大的一组（${shaftNames}）折算到手轮的总阻力 = ${best.groupDemand}，` +
        `跨出该组的各带上限之和（${capText}）= ${best.groupDemand.sub(best.deficit)}，` +
        `缺额 = ${best.groupDemand} − ${best.groupDemand.sub(best.deficit)} = ${best.deficit}。` +
        `本次转动已暂停，刻度和连接照旧。`,
    };
  }

  return { kind: 'ok', total, demands, capacities };
}
