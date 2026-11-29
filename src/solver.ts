import { Frac } from './fraction';
import { AppState, Belt, beltLabel } from './model';

/**
 * 传动规则：已挂带两端同向转动，转速与各自齿数成反比，
 * 即跨过带 (a,ta)—(b,tb) 时有 ω_b = ω_a · ta/tb。
 * 未与手轮同组的轴不随手轮转（速比为 null）。
 */
export interface RatiosResult {
  /** 各轴相对手轮的速比；null 表示未连手轮（停在原刻度） */
  r: (Frac | null)[];
  /** 已挂带自身成环且速比矛盾时的说明 */
  error: string | null;
}

export function computeRatios(n: number, hand: number, belts: Belt[]): RatiosResult {
  const r: (Frac | null)[] = new Array<Frac | null>(n).fill(null);
  r[hand] = Frac.one();
  const adj: { to: number; ratio: Frac }[][] = Array.from({ length: n }, () => []);
  for (const b of belts) {
    adj[b.a].push({ to: b.b, ratio: Frac.of(b.ta, b.tb) });
    adj[b.b].push({ to: b.a, ratio: Frac.of(b.tb, b.ta) });
  }
  const queue: number[] = [hand];
  while (queue.length > 0) {
    const u = queue.shift()!;
    for (const { to, ratio } of adj[u]) {
      const expect = r[u]!.mul(ratio);
      if (r[to] === null) {
        r[to] = expect;
        queue.push(to);
      } else if (r[to]!.cmp(expect) !== 0) {
        return {
          r,
          error: `已挂带在轴${u + 1}与轴${to + 1}之间传动冲突：沿传动链算得轴${to + 1}速比应为 ${expect}，但其当前速比是 ${r[to]}`,
        };
      }
    }
  }
  return { r, error: null };
}

export type SolveResult =
  | {
      kind: 'ok';
      /** 从当前位置起向前要转的手轮圈数，0 ≤ θ < 1 */
      theta: Frac;
      /** 转到后手轮的刻度 */
      handTarget: Frac;
      /** 转到后待挂两轴的刻度 */
      posA: Frac;
      posB: Frac;
      /** 对齿差 ta·posA − tb·posB，必为整数 */
      diff: Frac;
    }
  | { kind: 'no-align'; reason: string }
  | { kind: 'conflict'; reason: string }
  | { kind: 'invalid'; reason: string };

/**
 * 对待挂带 (a,ta)—(b,tb)：
 * 对齿条件为 ta·pa − tb·pb ∈ ℤ，其中 pa、pb 随 手轮转角 θ 线性变化。
 * 差值 D(θ) = D0 + θ·s，D0 = ta·pa − tb·pb，s = ta·ra − tb·rb。
 */
export function solve(state: AppState): SolveResult {
  const { n, hand, pos, belts, pending } = state;
  const { a, ta, b, tb } = pending;
  if (a === b) return { kind: 'invalid', reason: '待挂带两端不能是同一根轴' };
  const { r, error } = computeRatios(n, hand, belts);
  if (error) return { kind: 'invalid', reason: `已挂带本身有传动冲突：${error}` };

  const ra = r[a];
  const rb = r[b];
  if (ra === null && rb === null) {
    return {
      kind: 'invalid',
      reason: '待挂带至少一端要连着手轮（经已挂带与手轮同一传动组），当前两端都不在手轮组里',
    };
  }

  const taF = Frac.of(ta);
  const tbF = Frac.of(tb);
  const d0 = pos[a].mul(taF).sub(pos[b].mul(tbF));
  const s = (ra ?? Frac.zero()).mul(taF).sub((rb ?? Frac.zero()).mul(tbF));
  const bothConnected = ra !== null && rb !== null;

  // 两端都已在手轮组里，挂带会闭合一个环：速比必须自洽，否则挂后传动冲突
  if (bothConnected && !s.isZero()) {
    const existing = rb!.div(ra!);
    const required = Frac.of(ta, tb);
    return {
      kind: 'conflict',
      reason:
        `轴${a + 1}、轴${b + 1}都已在手轮传动链上，挂带会闭合成环：` +
        `现有传动要求 轴${b + 1}/轴${a + 1} 速比 = ${existing}，` +
        `新带 ${beltLabel(pending)} 要求 = ${required}，二者不一致，挂上即别劲`,
    };
  }

  const finish = (theta: Frac): SolveResult => {
    const handTarget = pos[hand].add(theta);
    const posA = pos[a].add((ra ?? Frac.zero()).mul(theta));
    const posB = pos[b].add((rb ?? Frac.zero()).mul(theta));
    const diff = posA.mul(taF).sub(posB.mul(tbF));
    return { kind: 'ok', theta, handTarget, posA, posB, diff };
  };

  if (s.isZero()) {
    // 两端同组且速比自洽：相对相位被锁死，差值不随转角变化
    if (d0.isInt()) return finish(Frac.zero());
    return {
      kind: 'no-align',
      reason:
        `轴${a + 1}、轴${b + 1}已被已有传动锁成固定相位，` +
        `齿数×圈数之差恒为 ${d0}（不是整数），怎么转都对不上齿`,
    };
  }

  // 恰有一端连手轮：D(θ) 随转角变化，解 D(θ) = 整数 k，取最小 θ ≥ 0
  const k = s.sign() > 0 ? d0.ceil() : d0.floor();
  const theta = Frac.of(k).sub(d0).div(s);
  if (theta.ge(Frac.one())) {
    return {
      kind: 'no-align',
      reason:
        `手轮从当前位置向前不到一圈内，齿数×圈数之差始终不是整数` +
        `（最近的可挂点也要向前转 ${theta} 圈，超出一圈）`,
    };
  }
  return finish(theta);
}

export type HangResult = { ok: true } | { ok: false; reason: string };

/**
 * 在当前刻度尝试挂带：必须此刻就对齿（θ = 0）且挂后不冲突。
 * 返回 ok 时调用方才把待挂带并入已挂带；否则一切照旧。
 */
export function tryHang(state: AppState): HangResult {
  const res = solve(state);
  switch (res.kind) {
    case 'ok':
      if (res.theta.isZero()) return { ok: true };
      return {
        ok: false,
        reason:
          `当前刻度未对齿，拒挂。需先把手轮向前转 ${res.theta} 圈` +
          `（到刻度 ${res.handTarget}）再挂`,
      };
    case 'no-align':
      return { ok: false, reason: `无法对齿，拒挂。${res.reason}` };
    case 'conflict':
      return { ok: false, reason: `挂后传动冲突，拒挂。${res.reason}` };
    case 'invalid':
      return { ok: false, reason: res.reason };
  }
}

/**
 * 试转：手轮转 delta 圈（可负），手轮组各轴按速比联动，其余轴停在原刻度。
 * 返回错误说明（已挂带冲突时），正常返回 null。
 */
export function applyTurn(state: AppState, delta: Frac): string | null {
  const { r, error } = computeRatios(state.n, state.hand, state.belts);
  if (error) return `已挂带传动冲突，无法试转：${error}`;
  for (let i = 0; i < state.n; i++) {
    const ri = r[i];
    if (ri !== null) state.pos[i] = state.pos[i].add(ri.mul(delta));
  }
  return null;
}
