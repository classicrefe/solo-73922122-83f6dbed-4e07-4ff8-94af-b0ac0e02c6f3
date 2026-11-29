import { describe, expect, it } from 'vitest';
import { Frac } from '../src/fraction';
import { defaultState } from '../src/model';
import { applyTurn, computeRatios, solve, tryHang } from '../src/solver';

describe('Frac 分数运算', () => {
  it('解析整数、分数、小数、负数', () => {
    expect(Frac.parse('3').toString()).toBe('3');
    expect(Frac.parse('3/8').toString()).toBe('3/8');
    expect(Frac.parse('-2/4').toString()).toBe('-1/2');
    expect(Frac.parse('0.375').toString()).toBe('3/8');
    expect(Frac.parse('1.25').toString()).toBe('5/4');
    expect(Frac.parse(' 2／3 ').toString()).toBe('2/3');
  });

  it('拒绝非法输入', () => {
    expect(() => Frac.parse('')).toThrow();
    expect(() => Frac.parse('1/0')).toThrow('分母');
    expect(() => Frac.parse('abc')).toThrow('无法解析');
  });

  it('四则运算与约分', () => {
    expect(Frac.parse('1/7').add(Frac.parse('1/42')).toString()).toBe('1/6');
    expect(Frac.parse('2/3').mul(Frac.parse('24')).toString()).toBe('16');
    expect(Frac.of(4, 7).div(Frac.of(16)).toString()).toBe('1/28');
    expect(Frac.parse('1/4').sub(Frac.parse('1/2')).toString()).toBe('-1/4');
  });

  it('ceil/floor 含负数', () => {
    expect(Frac.of(24, 7).ceil()).toBe(4n);
    expect(Frac.of(24, 7).floor()).toBe(3n);
    expect(Frac.of(-7, 2).ceil()).toBe(-3n);
    expect(Frac.of(-7, 2).floor()).toBe(-4n);
    expect(Frac.of(4).ceil()).toBe(4n);
  });

  it('小数部分落在 [0,1)', () => {
    expect(Frac.of(29, 28).fracPart().toString()).toBe('1/28');
    expect(Frac.of(-1, 4).fracPart().toString()).toBe('3/4');
  });
});

describe('computeRatios 传动速比', () => {
  it('沿传动链速比 = 齿数反比，未连手轮的轴为 null', () => {
    const { r, error } = computeRatios(4, 0, [
      { a: 0, ta: 20, b: 1, tb: 30, limit: null },
      { a: 1, ta: 24, b: 2, tb: 36, limit: null },
    ]);
    expect(error).toBeNull();
    expect(r[0]?.toString()).toBe('1');
    expect(r[1]?.toString()).toBe('2/3');
    expect(r[2]?.toString()).toBe('4/9');
    expect(r[3]).toBeNull();
  });

  it('已挂带成环且速比矛盾时报冲突', () => {
    const { error } = computeRatios(3, 0, [
      { a: 0, ta: 1, b: 1, tb: 1, limit: null },
      { a: 1, ta: 1, b: 2, tb: 1, limit: null },
      { a: 0, ta: 1, b: 2, tb: 2, limit: null },
    ]);
    expect(error).toContain('冲突');
  });
});

describe('solve 找可挂位置', () => {
  it('示例：手轮向前 1/28 圈', () => {
    const res = solve(defaultState());
    if (res.kind !== 'ok') throw new Error(`应可挂，实际 ${res.kind}`);
    expect(res.theta.toString()).toBe('1/28');
    expect(res.handTarget.toString()).toBe('1/28');
    expect(res.posA.toString()).toBe('1/6');
    expect(res.posB.toString()).toBe('0');
    expect(res.diff.isInt()).toBe(true);
    expect(res.diff.toString()).toBe('4');
  });

  it('当前已对齐时 θ = 0', () => {
    const s = defaultState();
    s.pos = [Frac.of(0), Frac.of(0), Frac.of(0), Frac.of(0)];
    const res = solve(s);
    if (res.kind !== 'ok') throw new Error('应可挂');
    expect(res.theta.isZero()).toBe(true);
  });

  it('两端被已有传动锁死且相位错：无法对齿', () => {
    const res = solve({
      n: 2,
      hand: 0,
      pos: [Frac.of(0), Frac.of(1, 3)],
      load: [Frac.zero(), Frac.zero()],
      loadCheck: false,
      belts: [{ a: 0, ta: 20, b: 1, tb: 40, limit: null }],
      pending: { a: 0, ta: 20, b: 1, tb: 40, limit: null },
    });
    if (res.kind !== 'no-align') throw new Error(`应无法对齿，实际 ${res.kind}`);
    expect(res.reason).toContain('-40/3');
  });

  it('两端已在手轮组且速比矛盾：挂后传动冲突', () => {
    const res = solve({
      n: 2,
      hand: 0,
      pos: [Frac.of(0), Frac.of(0)],
      load: [Frac.zero(), Frac.zero()],
      loadCheck: false,
      belts: [{ a: 0, ta: 20, b: 1, tb: 40, limit: null }],
      pending: { a: 0, ta: 30, b: 1, tb: 30, limit: null },
    });
    if (res.kind !== 'conflict') throw new Error(`应冲突，实际 ${res.kind}`);
    expect(res.reason).toContain('1/2');
  });

  it('一圈内找不到解：无法对齿', () => {
    const res = solve({
      n: 3,
      hand: 0,
      pos: [Frac.of(0), Frac.of(1, 10), Frac.of(0)],
      load: [Frac.zero(), Frac.zero(), Frac.zero()],
      loadCheck: false,
      belts: [{ a: 0, ta: 1, b: 1, tb: 2, limit: null }],
      pending: { a: 1, ta: 1, b: 2, tb: 1, limit: null },
    });
    if (res.kind !== 'no-align') throw new Error(`应无法对齿，实际 ${res.kind}`);
    expect(res.reason).toContain('9/5');
  });

  it('待挂带两端是同一根轴：提示无效', () => {
    const res = solve({
      n: 2,
      hand: 0,
      pos: [Frac.of(0), Frac.of(0)],
      load: [Frac.zero(), Frac.zero()],
      loadCheck: false,
      belts: [],
      pending: { a: 0, ta: 10, b: 0, tb: 20, limit: null },
    });
    expect(res.kind).toBe('invalid');
  });

  it('待挂带两端都不连手轮：提示无效', () => {
    const res = solve({
      n: 4,
      hand: 0,
      pos: [Frac.of(0), Frac.of(0), Frac.of(0), Frac.of(0)],
      load: [Frac.zero(), Frac.zero(), Frac.zero(), Frac.zero()],
      loadCheck: false,
      belts: [],
      pending: { a: 2, ta: 10, b: 3, tb: 10, limit: null },
    });
    expect(res.kind).toBe('invalid');
  });
});

describe('tryHang / applyTurn 挂带与试转', () => {
  it('未对齿时拒挂，状态照旧', () => {
    const s = defaultState();
    const before = JSON.stringify(s.pos.map((p) => p.toString()));
    const res = tryHang(s);
    if (res.ok) throw new Error('应拒挂');
    expect(res.reason).toContain('1/28');
    expect(JSON.stringify(s.pos.map((p) => p.toString()))).toBe(before);
    expect(s.belts).toHaveLength(1);
  });

  it('转到可挂位置后挂带成功，之后按新连接试转', () => {
    const s = defaultState();
    expect(applyTurn(s, Frac.of(1, 28))).toBeNull();
    expect(s.pos[0].toString()).toBe('1/28');
    expect(s.pos[1].toString()).toBe('1/6');
    const hang = tryHang(s);
    expect(hang.ok).toBe(true);
    s.belts.push({ ...s.pending });
    // 挂带当刻刻度照留
    expect(s.pos[1].toString()).toBe('1/6');
    expect(s.pos[2].toString()).toBe('0');
    // 新连接：轴3 速比 4/9，轴4 仍不动
    expect(applyTurn(s, Frac.of(1))).toBeNull();
    expect(s.pos[2].toString()).toBe('4/9');
    expect(s.pos[3].toString()).toBe('0');
  });

  it('试转只动手轮组，未连手轮的轴停在原刻度', () => {
    const s = defaultState();
    applyTurn(s, Frac.of(1, 4));
    expect(s.pos[0].toString()).toBe('1/4');
    expect(s.pos[1].toString()).toBe('13/42'); // 1/7 + (2/3)(1/4)
    expect(s.pos[2].toString()).toBe('0');
    expect(s.pos[3].toString()).toBe('0');
  });
});
