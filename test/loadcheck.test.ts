import { describe, expect, it } from 'vitest';
import { Frac } from '../src/fraction';
import { AppState, Belt, defaultState } from '../src/model';
import { checkLoad } from '../src/loadcheck';

const f = (s: string): Frac => Frac.parse(s);

/** 手轮在轴0 的便捷构造 */
function makeState(
  belts: Belt[],
  load: string[],
  loadCheck = true,
  n?: number,
  hand = 0,
): AppState {
  const count = n ?? load.length;
  return {
    n: count,
    hand,
    pos: Array.from({ length: count }, () => Frac.zero()),
    load: load.map((s) => (s.trim() === '' ? Frac.zero() : f(s))),
    loadCheck,
    belts,
    pending: { a: 0, ta: 10, b: 1, tb: 10, limit: null },
  };
}

const belt = (a: number, ta: number, b: number, tb: number, limit: string | null): Belt => ({
  a,
  ta,
  b,
  tb,
  limit: limit === null ? null : f(limit),
});

describe('checkLoad 负载校核', () => {
  it('开关关闭时直接 off，不做任何校核', () => {
    const s = makeState([belt(0, 20, 1, 30, null)], ['', ''], false);
    expect(checkLoad(s).kind).toBe('off');
  });

  it('组内有带没填上限 → missing，列出缺填的带并要求补填', () => {
    const s = makeState([belt(0, 20, 1, 30, null)], ['0', '5']);
    const r = checkLoad(s);
    if (r.kind !== 'missing') throw new Error(`应 missing，实际 ${r.kind}`);
    expect(r.belts).toHaveLength(1);
    expect(r.belts[0].index).toBe(0);
    expect(r.reason).toContain('补填');
  });

  it('组外的带（两端都不连手轮）不要求填上限', () => {
    const s = makeState(
      [belt(0, 1, 1, 1, '10'), belt(2, 1, 3, 1, null)],
      ['0', '5', '0', '0'],
      true,
      4,
    );
    const r = checkLoad(s);
    expect(r.kind).toBe('ok');
  });

  it('串联：带折算上限不足 → short，缺额 = 组内总阻力 − 跨带上限', () => {
    // 手轮轴0 —带(1:1)— 轴1，r1=1；轴1 阻力 5，带上限（A端在轴0）3 → 折算容量 1×3=3
    const s = makeState([belt(0, 1, 1, 1, '3')], ['0', '5']);
    const r = checkLoad(s);
    if (r.kind !== 'short') throw new Error(`应 short，实际 ${r.kind}`);
    expect(r.deficit.toString()).toBe('2');
    expect(r.group).toEqual([1]);
    expect(r.groupDemand.toString()).toBe('5');
    expect(r.crossing).toHaveLength(1);
    expect(r.crossing[0].capacity.toString()).toBe('3');
    expect(r.reason).toContain('缺额');
  });

  it('串联：上限足够 → ok，总需求按速比折算', () => {
    // 带 20:30 → r1 = 2/3；轴1 阻力 6 → 折算需求 4；A端在轴0，上限 5 → 容量 5
    const s = makeState([belt(0, 20, 1, 30, '5')], ['0', '6']);
    const r = checkLoad(s);
    if (r.kind !== 'ok') throw new Error(`应 ok，实际 ${r.kind}`);
    expect(r.total.toString()).toBe('4');
    expect(r.capacities[0].capacity.toString()).toBe('5');
  });

  it('两路分担：各带都够、合力供足两根从动轴 → ok', () => {
    // 轴0(手轮) 分两路：带1 → 轴1，带2 → 轴2，均 1:1，r1=r2=1
    // 轴1 阻力 3、轴2 阻力 4；两带上限各 4。单子集：3≤4、4≤4；并集 7≤8 → 通过
    const s = makeState(
      [belt(0, 1, 1, 1, '4'), belt(0, 1, 2, 1, '4')],
      ['0', '3', '4'],
    );
    const r = checkLoad(s);
    if (r.kind !== 'ok') throw new Error(`应 ok，实际 ${r.kind}`);
    expect(r.total.toString()).toBe('7');
  });

  it('两路分担：单根都够但合力超总带宽 → 并集缺额最大，拒转', () => {
    // 同上但两带上限各 3：单子集 3≤3、4>3（轴2 已先超）；并集 7 − 6 = 1
    const s = makeState(
      [belt(0, 1, 1, 1, '3'), belt(0, 1, 2, 1, '3')],
      ['0', '3', '4'],
    );
    const r = checkLoad(s);
    if (r.kind !== 'short') throw new Error(`应 short，实际 ${r.kind}`);
    // 最大缺额来自 {轴2}：4 − 3 = 1（与并集缺额同为 1，枚举先取到 {轴2}）
    expect(r.deficit.toString()).toBe('1');
    expect(r.group).toEqual([2]);
  });

  it('调小某条带上限后由通过变拒转（边界：恰好相等时通过）', () => {
    const s = makeState(
      [belt(0, 1, 1, 1, '4'), belt(0, 1, 2, 1, '4')],
      ['0', '3', '4'],
    );
    expect(checkLoad(s).kind).toBe('ok');
    // 把带2上限从 4 调到 3：轴2 需求 4 > 容量 3 → 缺额 1
    s.belts[1].limit = f('3');
    const r = checkLoad(s);
    if (r.kind !== 'short') throw new Error(`应 short，实际 ${r.kind}`);
    expect(r.deficit.toString()).toBe('1');
    // 再调回 4（恰好相等）→ 恢复通过
    s.belts[1].limit = f('4');
    expect(checkLoad(s).kind).toBe('ok');
  });

  it('分数精确折算：阻力 1/7、速比 2/3、上限按 A 端速比折算', () => {
    // 带 20:30，r1=2/3；轴1 阻力 1/7 → 需求 2/21；A端在轴0(r=1)，上限 1/3 → 容量 1/3
    const s = makeState([belt(0, 20, 1, 30, '1/3')], ['0', '1/7']);
    const r = checkLoad(s);
    if (r.kind !== 'ok') throw new Error(`应 ok，实际 ${r.kind}`);
    expect(r.total.toString()).toBe('2/21');
    expect(r.capacities[0].capacity.toString()).toBe('1/3');

    // 上限调到 1/21：容量 1/21 < 2/21 → 缺额 1/21
    s.belts[0].limit = f('1/21');
    const r2 = checkLoad(s);
    if (r2.kind !== 'short') throw new Error(`应 short，实际 ${r2.kind}`);
    expect(r2.deficit.toString()).toBe('1/21');
  });

  it('带可向任一端传力：A 端在从动轴侧时容量仍按 A 端速比折算', () => {
    // 带声明为 轴1(A,1齿)—轴0(B,1齿)，r1=1；轴1 阻力 5，上限 5 → 容量 1×5=5，通过
    const s = makeState([belt(1, 1, 0, 1, '5')], ['0', '5']);
    const r = checkLoad(s);
    expect(r.kind).toBe('ok');
    s.belts[0].limit = f('4');
    const r2 = checkLoad(s);
    if (r2.kind !== 'short') throw new Error(`应 short，实际 ${r2.kind}`);
    expect(r2.deficit.toString()).toBe('1');
  });

  it('手轮自身阻力计入总需求但不进入缺额分组', () => {
    // 手轮轴0 阻力 2，轴1 阻力 3（1:1 连接，上限 3）→ 总需求 2+3=5，带容量 3 恰好供轴1
    const s = makeState([belt(0, 1, 1, 1, '3')], ['2', '3']);
    const r = checkLoad(s);
    if (r.kind !== 'ok') throw new Error(`应 ok，实际 ${r.kind}`);
    expect(r.total.toString()).toBe('5');
    // 把带上限降到 2：轴1 缺 1；手轮阻力由手轮直接供给、不经过带，不影响缺额
    s.belts[0].limit = f('2');
    const r2 = checkLoad(s);
    if (r2.kind !== 'short') throw new Error(`应 short，实际 ${r2.kind}`);
    expect(r2.deficit.toString()).toBe('1');
    expect(r2.group).toEqual([1]);
    expect(r2.total.toString()).toBe('5');
  });

  it('未连手轮的轴与带不参与校核', () => {
    // 手轮组只有 轴0—轴1；轴2、轴3 在组外，阻力再大也不计入
    const s = makeState(
      [belt(0, 1, 1, 1, '2'), belt(2, 1, 3, 1, null)],
      ['0', '2', '999', '999'],
      true,
      4,
    );
    const r = checkLoad(s);
    if (r.kind !== 'ok') throw new Error(`应 ok，实际 ${r.kind}`);
    expect(r.total.toString()).toBe('2');
  });

  it('空阻力按零算：全部为空、上限为 0 也能通过', () => {
    const s = makeState([belt(0, 1, 1, 1, '0')], ['', '']);
    const r = checkLoad(s);
    expect(r.kind).toBe('ok');
    if (r.kind === 'ok') expect(r.total.isZero()).toBe(true);
  });

  it('带容量为 0 且从动轴有阻力：缺额报在非空组上（而非空集）', () => {
    const s = makeState([belt(0, 1, 1, 1, '0')], ['0', '2']);
    const r = checkLoad(s);
    if (r.kind !== 'short') throw new Error(`应 short，实际 ${r.kind}`);
    expect(r.group).toEqual([1]);
    expect(r.deficit.toString()).toBe('2');
  });

  it('已挂带传动冲突 → conflict，不进入后续校核', () => {
    const s = makeState(
      [
        belt(0, 1, 1, 1, '10'),
        belt(1, 1, 2, 1, '10'),
        belt(0, 1, 2, 2, '10'),
      ],
      ['0', '0', '0'],
    );
    const r = checkLoad(s);
    expect(r.kind).toBe('conflict');
  });

  it('默认示例（开关关闭）不影响原有求解', () => {
    const s = defaultState();
    expect(checkLoad(s).kind).toBe('off');
  });
});
