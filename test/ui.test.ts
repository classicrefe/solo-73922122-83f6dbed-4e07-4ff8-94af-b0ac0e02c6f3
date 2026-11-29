import { beforeEach, describe, expect, it } from 'vitest';
import { initApp } from '../src/ui';

/**
 * 页面级实测：在 happy-dom 里真实渲染页面、点击按钮，
 * 走一遍「计算 → 拒挂 → 转到可挂位置 → 挂带 → 按新连接试转」全流程。
 */
function q<T extends HTMLElement>(sel: string): T {
  const node = document.querySelector(sel);
  if (!node) throw new Error(`找不到元素 ${sel}`);
  return node as T;
}

function text(sel: string): string {
  return q(sel).textContent ?? '';
}

beforeEach(() => {
  document.body.innerHTML = '<div id="app"></div>';
  initApp(document.getElementById('app')!);
});

describe('页面全流程：挂带前后', () => {
  it('默认示例算出手轮向前 1/28 圈', () => {
    expect(text('[data-testid="verdict-ok"]')).toContain('1/28');
    expect(text('[data-testid="result-panel"]')).toContain('差 = 4');
  });

  it('未对齿直接挂带 → 拒挂，刻度和连接照旧', () => {
    q<HTMLButtonElement>('[data-testid="hang-btn"]').click();
    expect(text('[data-testid="msg-panel"]')).toContain('拒挂');
    expect(text('[data-testid="msg-panel"]')).toContain('照旧');
    // 刻度照旧
    expect(text('[data-testid="status-pos-0"]')).toBe('0');
    expect(text('[data-testid="status-pos-1"]')).toBe('1/7');
    // 连接照旧：仍只有 1 条已挂带 + 1 条待挂带
    expect(document.querySelectorAll('.belt-row')).toHaveLength(2);
  });

  it('转到可挂位置 → 挂带成功，刻度照留，之后按新连接试转', () => {
    // 转到可挂位置
    q<HTMLButtonElement>('[data-testid="goto-btn"]').click();
    expect(text('[data-testid="msg-panel"]')).toContain('1/28');
    expect(text('[data-testid="status-pos-0"]')).toBe('1/28');
    expect(text('[data-testid="status-pos-1"]')).toBe('1/6');
    expect(text('[data-testid="status-pos-2"]')).toBe('0'); // 未连手轮，没动
    // 刻度输入框同步
    expect(q<HTMLInputElement>('[data-pos="0"]').value).toBe('1/28');
    // 到位后提示当前即可挂
    expect(text('[data-testid="verdict-ok"]')).toContain('当前位置即可挂带');

    // 挂带
    q<HTMLButtonElement>('[data-testid="hang-btn"]').click();
    expect(text('[data-testid="msg-panel"]')).toContain('已挂上');
    expect(text('[data-testid="msg-panel"]')).toContain('刻度照留');
    // 挂带当刻各轴刻度照留
    expect(text('[data-testid="status-pos-0"]')).toBe('1/28');
    expect(text('[data-testid="status-pos-1"]')).toBe('1/6');
    expect(text('[data-testid="status-pos-2"]')).toBe('0');
    // 连接更新：2 条已挂带 + 1 条待挂带
    expect(document.querySelectorAll('.belt-row')).toHaveLength(3);
    // 轴3 现在连手轮，速比 4/9
    expect(text('[data-testid="status-body"]')).toContain('4/9');

    // 挂带后按新连接试转：手轮 +1 圈
    const delta = q<HTMLInputElement>('[data-testid="delta-input"]');
    delta.value = '1';
    q<HTMLButtonElement>('[data-testid="turn-btn"]').click();
    expect(text('[data-testid="status-pos-0"]')).toBe('29/28');
    expect(text('[data-testid="status-pos-1"]')).toBe('5/6');
    expect(text('[data-testid="status-pos-2"]')).toBe('4/9'); // 新连上的轴3 联动
    expect(text('[data-testid="status-pos-3"]')).toBe('0'); // 轴4 仍停在原刻度
  });

  it('试转只动手轮组', () => {
    const delta = q<HTMLInputElement>('[data-testid="delta-input"]');
    delta.value = '1/4';
    q<HTMLButtonElement>('[data-testid="turn-btn"]').click();
    expect(text('[data-testid="status-pos-0"]')).toBe('1/4');
    expect(text('[data-testid="status-pos-1"]')).toBe('13/42');
    expect(text('[data-testid="status-pos-2"]')).toBe('0');
    expect(text('[data-testid="status-pos-3"]')).toBe('0');
  });
});

describe('页面上的失败情形', () => {
  function setPending(a: number, ta: string, b: number, tb: string): void {
    const selA = q<HTMLSelectElement>('[data-testid="pend-a"]');
    const selB = q<HTMLSelectElement>('[data-testid="pend-b"]');
    const inA = q<HTMLInputElement>('[data-testid="pend-ta"]');
    const inB = q<HTMLInputElement>('[data-testid="pend-tb"]');
    selA.value = String(a);
    selA.dispatchEvent(new Event('change', { bubbles: true }));
    inA.value = ta;
    inA.dispatchEvent(new Event('input', { bubbles: true }));
    selB.value = String(b);
    selB.dispatchEvent(new Event('change', { bubbles: true }));
    inB.value = tb;
    inB.dispatchEvent(new Event('input', { bubbles: true }));
  }

  it('待挂带两端都不连手轮 → 提示无法计算', () => {
    setPending(2, '10', 3, '10'); // 轴3、轴4 都不在手轮组
    expect(text('[data-testid="verdict-invalid"]')).toContain('无法计算');
    expect(text('[data-testid="result-panel"]')).toContain('至少一端要连着手轮');
  });

  it('挂后传动冲突 → 页面给出冲突说明', () => {
    // 已挂 1—2（20:30，速比 2/3），待挂 1—2 用 30:30（要求速比 1）→ 冲突
    setPending(0, '30', 1, '30');
    expect(text('[data-testid="verdict-conflict"]')).toContain('挂后传动冲突');
    // 冲突时挂带被拒，连接照旧
    q<HTMLButtonElement>('[data-testid="hang-btn"]').click();
    expect(text('[data-testid="msg-panel"]')).toContain('拒挂');
    expect(document.querySelectorAll('.belt-row')).toHaveLength(2);
  });

  it('无法对齿 → 页面说明原因', () => {
    // 待挂 1—2 与已挂同齿比（20:30），但轴2 刻度 1/7 使差值恒非整数
    setPending(0, '20', 1, '30');
    expect(text('[data-testid="verdict-noalign"]')).toContain('无法对齿');
  });

  it('刻度填错会标错并阻止计算', () => {
    const pos0 = q<HTMLInputElement>('[data-pos="0"]');
    pos0.value = 'abc';
    pos0.dispatchEvent(new Event('input', { bubbles: true }));
    expect(text('[data-testid="result-panel"]')).toContain('请先修正输入');
    pos0.value = '1/2';
    pos0.dispatchEvent(new Event('input', { bubbles: true }));
    expect(text('[data-testid="status-pos-0"]')).toBe('1/2');
  });
});
