import { beforeEach, describe, expect, it } from 'vitest';
import { initApp } from '../src/ui';

/**
 * 负载校核的页面级实测：真实渲染、填值、勾选开关、点试转/转到可挂位置，
 * 覆盖 缺上限暂停、两路分担通过、调低上限拒转、关闭开关恢复、拒转后刻度照旧。
 */
function q<T extends HTMLElement>(sel: string): T {
  const node = document.querySelector(sel);
  if (!node) throw new Error(`找不到元素 ${sel}`);
  return node as T;
}

function text(sel: string): string {
  return q(sel).textContent ?? '';
}

function setText(input: HTMLInputElement, value: string): void {
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

beforeEach(() => {
  document.body.innerHTML = '<div id="app"></div>';
  initApp(document.getElementById('app')!);
});

/** 勾选负载校核开关 */
function enableCheck(): void {
  const t = q<HTMLInputElement>('[data-testid="load-check-toggle"]');
  t.checked = true;
  t.dispatchEvent(new Event('change', { bubbles: true }));
}

function turn(delta: string): void {
  setText(q<HTMLInputElement>('[data-testid="delta-input"]'), delta);
  q<HTMLButtonElement>('[data-testid="turn-btn"]').click();
}

/** 点「＋ 添加已挂带」按钮 */
function addBelt(): void {
  q<HTMLButtonElement>('[data-testid="add-belt-btn"]').click();
}

describe('页面：负载校核开关与缺额暂停', () => {
  it('默认关闭：不校核，试转照常；开启后未填上限即暂停转动', () => {
    // 默认关闭，试转正常
    turn('1/4');
    expect(text('[data-testid="status-pos-0"]')).toBe('1/4');
    expect(text('[data-testid="msg-panel"]')).toContain('已试转');

    // 回到 0 再开启
    turn('-1/4');
    expect(text('[data-testid="status-pos-0"]')).toBe('0');
    enableCheck();
    // 面板提示补填，试转被暂停
    expect(text('[data-testid="load-panel"]')).toContain('补填');
    turn('1/4');
    expect(text('[data-testid="msg-panel"]')).toContain('没填');
    // 刻度照旧
    expect(text('[data-testid="status-pos-0"]')).toBe('0');
  });

  it('组外的带没填上限不拦手轮组转动', () => {
    // 添加一条 轴3—轴4 的带（两端都不在手轮组）
    addBelt();
    const rows = document.querySelectorAll('.belt-row');
    const newRow = rows[1];
    const selA = newRow.querySelector<HTMLSelectElement>('select[data-belt$="-a"]')!;
    const selB = newRow.querySelector<HTMLSelectElement>('select[data-belt$="-b"]')!;
    selA.value = '2';
    selA.dispatchEvent(new Event('change', { bubbles: true }));
    selB.value = '3';
    selB.dispatchEvent(new Event('change', { bubbles: true }));
    // 手轮组的带1 填上上限，组外带2 留空
    setText(q<HTMLInputElement>('[data-testid="belt-limit-0"]'), '10');
    enableCheck();
    expect(text('[data-testid="load-ok"]')).toContain('校核通过');
    turn('1/4');
    expect(text('[data-testid="status-pos-0"]')).toBe('1/4');
  });
});

describe('页面：两路分担与调低上限拒转（实测主场景）', () => {
  /**
   * 搭两路分担（树状，不闭环）：
   *   带1：轴1(A,1齿) — 轴2(B,1齿)，带2：轴1(A,1齿) — 轴3(B,1齿)
   *   手轮在轴1，r_轴2 = r_轴3 = 1
   *   轴2 阻力 3、轴3 阻力 4；两带 A 端上限各 4
   *   单子集 3≤4、4≤4；并集 7≤8 → 校核通过
   */
  function setupTwoPaths(): void {
    // 带1 改 1:1
    setText(q<HTMLInputElement>('[data-belt$="0-ta"]'), '1');
    setText(q<HTMLInputElement>('[data-belt$="0-tb"]'), '1');
    // 加带2：默认 轴1—轴2，把 B 端改到轴3，并改 1:1
    addBelt();
    const selB1 = q<HTMLSelectElement>('[data-belt$="1-b"]');
    selB1.value = '2';
    selB1.dispatchEvent(new Event('change', { bubbles: true }));
    setText(q<HTMLInputElement>('[data-belt$="1-ta"]'), '1');
    setText(q<HTMLInputElement>('[data-belt$="1-tb"]'), '1');
    // 阻力：轴2=3、轴3=4（轴1、轴4 留空按 0）
    setText(q<HTMLInputElement>('[data-load="1"]'), '3');
    setText(q<HTMLInputElement>('[data-load="2"]'), '4');
    // 两带上限各 4
    setText(q<HTMLInputElement>('[data-testid="belt-limit-0"]'), '4');
    setText(q<HTMLInputElement>('[data-testid="belt-limit-1"]'), '4');
    enableCheck();
  }

  it('两路分担：校核通过，试转放行，总需求 7', () => {
    setupTwoPaths();
    expect(text('[data-testid="load-ok"]')).toContain('校核通过');
    expect(text('[data-testid="load-ok"]')).toContain('7');
    turn('1/2');
    expect(text('[data-testid="msg-panel"]')).toContain('已试转');
    expect(text('[data-testid="status-pos-0"]')).toBe('1/2');
    expect(text('[data-testid="status-pos-1"]')).toBe('9/14'); // 初始 1/7 + r·(1/2)
    expect(text('[data-testid="status-pos-2"]')).toBe('1/2'); // 初始 0 + r·(1/2)
  });

  it('调低带2上限到 3 → 校核不通过，试转拒转且刻度和连接照旧', () => {
    setupTwoPaths();
    expect(text('[data-testid="load-ok"]')).toContain('校核通过');

    // 调低带2（轴1—轴3）上限：4 → 3，轴3 需求 4 > 3，缺额 1
    setText(q<HTMLInputElement>('[data-testid="belt-limit-1"]'), '3');
    expect(text('[data-testid="load-short"]')).toContain('缺额 = 1');
    expect(text('[data-testid="load-panel"]')).toContain('轴3');

    // 试转被拒
    turn('1/2');
    expect(text('[data-testid="msg-panel"]')).toContain('供力不足');
    expect(text('[data-testid="msg-panel"]')).toContain('照旧');
    // 刻度照旧（默认刻度：轴1=0、轴2=1/7、轴3=0）
    expect(text('[data-testid="status-pos-0"]')).toBe('0');
    expect(text('[data-testid="status-pos-1"]')).toBe('1/7');
    expect(text('[data-testid="status-pos-2"]')).toBe('0');
    // 连接照旧：2 条已挂带 + 1 条待挂带
    expect(document.querySelectorAll('.belt-row')).toHaveLength(3);

    // 上限调回 4 → 恢复通过，试转放行
    setText(q<HTMLInputElement>('[data-testid="belt-limit-1"]'), '4');
    expect(text('[data-testid="load-ok"]')).toContain('校核通过');
    turn('1/2');
    expect(text('[data-testid="status-pos-0"]')).toBe('1/2');
  });

  it('关闭开关后即使上限不足也恢复转动', () => {
    setupTwoPaths();
    setText(q<HTMLInputElement>('[data-testid="belt-limit-1"]'), '0'); // 上限 0，必不过
    expect(text('[data-testid="load-short"]')).toContain('缺额');
    const t = q<HTMLInputElement>('[data-testid="load-check-toggle"]');
    t.checked = false;
    t.dispatchEvent(new Event('change', { bubbles: true }));
    turn('1/2');
    expect(text('[data-testid="msg-panel"]')).toContain('已试转');
    expect(text('[data-testid="status-pos-0"]')).toBe('1/2');
  });

  it('阻力矩填负数会标红并阻止试转', () => {
    enableCheck();
    const load1 = q<HTMLInputElement>('[data-load="1"]');
    setText(load1, '-2');
    expect(load1.classList.contains('bad')).toBe(true);
    turn('1/4');
    expect(text('[data-testid="msg-panel"]')).toContain('修正标红');
    expect(text('[data-testid="status-pos-0"]')).toBe('0');
  });

  it('「转到可挂位置」也走校核：缺上限时暂停、刻度照旧', () => {
    enableCheck(); // 默认已挂带没填上限
    const gotoBtn = q<HTMLButtonElement>('[data-testid="goto-btn"]');
    expect(gotoBtn.disabled).toBe(false); // 默认示例有可挂位置 1/28
    gotoBtn.click();
    expect(text('[data-testid="msg-panel"]')).toContain('没填');
    expect(text('[data-testid="status-pos-0"]')).toBe('0'); // 没转成
    // 补填后再点，转到 1/28
    setText(q<HTMLInputElement>('[data-testid="belt-limit-0"]'), '10');
    gotoBtn.click();
    expect(text('[data-testid="status-pos-0"]')).toBe('1/28');
    expect(text('[data-testid="msg-panel"]')).toContain('现在可以挂带');
  });

  it('挂上的新带未填上限：开启校核时试转提示补填，填好后放行', () => {
    // 默认待挂带 轴2—轴3；先填够带1 上限，转到可挂位置再挂
    setText(q<HTMLInputElement>('[data-testid="belt-limit-0"]'), '10');
    enableCheck();
    q<HTMLButtonElement>('[data-testid="goto-btn"]').click();
    expect(text('[data-testid="status-pos-0"]')).toBe('1/28');
    q<HTMLButtonElement>('[data-testid="hang-btn"]').click();
    expect(text('[data-testid="msg-panel"]')).toContain('已挂上');
    expect(text('[data-testid="msg-panel"]')).toContain('补填');
    // 新带没上限 → 试转暂停
    turn('1/4');
    expect(text('[data-testid="msg-panel"]')).toContain('没填');
    expect(text('[data-testid="status-pos-0"]')).toBe('1/28');
    // 补上上限后放行
    setText(q<HTMLInputElement>('[data-testid="belt-limit-1"]'), '10');
    turn('1/4');
    expect(text('[data-testid="msg-panel"]')).toContain('已试转');
  });
});
