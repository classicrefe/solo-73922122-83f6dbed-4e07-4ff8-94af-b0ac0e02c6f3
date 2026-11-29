import { Frac } from './fraction';

/** 一条同步带：挂在轴 a（带轮齿数 ta）与轴 b（带轮齿数 tb）之间 */
export interface Belt {
  a: number; // 轴号，0 起
  ta: number; // a 端带轮齿数，正整数
  b: number;
  tb: number;
  /** A 端能传递的最大转矩；null = 未填写（开启负载校核时禁止试转），非负分数 */
  limit: Frac | null;
}

/** 整机状态 */
export interface AppState {
  n: number; // 轴数，1..6
  hand: number; // 手轮轴号，0 起
  pos: Frac[]; // 各轴当前刻度（从对齿零位算起的圈数，可为分数）
  load: Frac[]; // 各轴阻力矩（非负分数，空着按 0 算）
  loadCheck: boolean; // 负载校核总开关
  belts: Belt[]; // 已挂带
  pending: Belt; // 待挂带（未挂上，不参与负载校核）
}

export const MAX_SHAFTS = 6;

export function beltLabel(b: Belt): string {
  return `轴${b.a + 1}(${b.ta}齿) — 轴${b.b + 1}(${b.tb}齿)`;
}

/** 默认示例：4 根轴，手轮在轴1，已挂 1—2，待挂 2—3，轴4 空着 */
export function defaultState(): AppState {
  return {
    n: 4,
    hand: 0,
    pos: [Frac.of(0), Frac.of(1, 7), Frac.of(0), Frac.of(0)],
    load: [Frac.zero(), Frac.zero(), Frac.zero(), Frac.zero()],
    loadCheck: false,
    belts: [{ a: 0, ta: 20, b: 1, tb: 30, limit: null }],
    pending: { a: 1, ta: 24, b: 2, tb: 36, limit: null },
  };
}
