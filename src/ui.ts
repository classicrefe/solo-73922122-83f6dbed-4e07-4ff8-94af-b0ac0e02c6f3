import { Frac } from './fraction';
import { AppState, Belt, MAX_SHAFTS, beltLabel, defaultState } from './model';
import { applyTurn, computeRatios, solve, tryHang, SolveResult } from './solver';
import { checkLoad, LoadCheckResult } from './loadcheck';

const BELT_COLORS = ['#2563eb', '#0891b2', '#7c3aed', '#c026d3', '#ea580c', '#16a34a', '#4f46e5', '#0d9488'];

/** 页面入口：把整机状态、表单、计算结果、试转/挂带操作、状态图都挂到 root 上 */
export function initApp(root: HTMLElement): void {
  let state: AppState = defaultState();
  const fieldErrors = new Map<string, string>();
  let lastResult: SolveResult | null = null;

  // ---------- 小工具 ----------
  function el<K extends keyof HTMLElementTagNameMap>(
    tag: K,
    attrs: Record<string, string> = {},
    ...children: (Node | string)[]
  ): HTMLElementTagNameMap[K] {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'class') node.className = v;
      else node.setAttribute(k, v);
    }
    for (const c of children) node.append(c);
    return node;
  }

  function setError(key: string, msg: string | null): void {
    if (msg === null) fieldErrors.delete(key);
    else fieldErrors.set(key, msg);
  }

  function parseTeeth(raw: string): number {
    const v = Number(raw);
    if (!Number.isInteger(v) || v < 1 || v > 9999) throw new Error('齿数须为 1~9999 的整数');
    return v;
  }

  /** 阻力矩 / 带上限：空着按 0；否则须为非负的整数、小数或分数 */
  function parseNonNegFrac(raw: string, what: string): Frac {
    const s = raw.trim();
    if (s === '') return Frac.zero();
    const v = Frac.parse(s);
    if (v.sign() < 0) throw new Error(`${what}不能为负数`);
    return v;
  }

  function shaftOptions(selected: number): HTMLOptionElement[] {
    const opts: HTMLOptionElement[] = [];
    for (let i = 0; i < state.n; i++) {
      const o = el('option', { value: String(i) }, `轴${i + 1}`);
      if (i === selected) o.selected = true;
      opts.push(o);
    }
    return opts;
  }

  // ---------- 页面骨架 ----------
  root.innerHTML = '';
  const app = el('div', { class: 'app' });
  root.append(app);

  app.append(el('h1', {}, '🛠️ 同步带复挂助手'));
  app.append(
    el(
      'p',
      { class: 'sub' },
      '先算准手轮该转到哪儿，再试转、挂带。刻度一律按分数精确计算：对齿条件 = 两端「齿数×圈数」之差为整数。',
    ),
  );

  // 1. 轴与手轮
  const shaftBody = el('tbody');
  const nSelect = el('select', { id: 'n-select', 'data-testid': 'n-select' });
  for (let i = 1; i <= MAX_SHAFTS; i++) {
    const o = el('option', { value: String(i) }, `${i} 根`);
    if (i === state.n) o.selected = true;
    nSelect.append(o);
  }
  nSelect.addEventListener('change', () => {
    const n = Number(nSelect.value);
    state.n = n;
    if (state.hand >= n) state.hand = n - 1;
    while (state.pos.length < n) state.pos.push(Frac.zero());
    state.pos.length = n;
    while (state.load.length < n) state.load.push(Frac.zero());
    state.load.length = n;
    const before = state.belts.length;
    state.belts = state.belts.filter((b) => b.a < n && b.b < n);
    if (state.belts.length < before) showMsg(`轴数减少，已移除超出范围的已挂带`, 'warn');
    for (const key of ['a', 'b'] as const) {
      if (state.pending[key] >= n) state.pending[key] = 0;
    }
    if (state.pending.a === state.pending.b) state.pending.b = (state.pending.a + 1) % n;
    fieldErrors.clear();
    rebuildShaftTable();
    rebuildBelts();
    rebuildPending();
    refresh();
  });
  app.append(
    el(
      'section',
      { class: 'card' },
      el('h2', {}, '① 轴与手轮'),
      el(
        'div',
        { class: 'row' },
        el('label', {}, '轴数（至多 6 根）：'),
        nSelect,
        el('span', { class: 'hint' }, '刻度 = 从对齿零位算起的圈数，可填分数，如 1/7、-2/3、0.375'),
      ),
      el(
        'table',
        { class: 'grid' },
        el(
          'thead',
          {},
          el(
            'tr',
            {},
            el('th', {}, '轴号'),
            el('th', {}, '当前刻度（圈）'),
            el('th', {}, '阻力矩（非负分数，空=0）'),
            el('th', {}, '手轮'),
          ),
        ),
        shaftBody,
      ),
    ),
  );

  // 2. 已挂带
  const beltsWrap = el('div');
  const addBeltBtn = el('button', { type: 'button', class: 'minor', 'data-testid': 'add-belt-btn' }, '＋ 添加已挂带');
  addBeltBtn.addEventListener('click', () => {
    if (state.n < 2) return;
    state.belts.push({ a: 0, ta: 20, b: 1, tb: 20, limit: null });
    rebuildBelts();
    refresh();
  });
  app.append(
    el(
      'section',
      { class: 'card' },
      el('h2', {}, '② 已挂带（两端同向转动，转速与各自齿数成反比）'),
      beltsWrap,
      addBeltBtn,
    ),
  );

  // 3. 待挂带
  const pendingWrap = el('div');
  app.append(
    el(
      'section',
      { class: 'card' },
      el('h2', {}, '③ 待挂带（至少一端连着手轮）'),
      pendingWrap,
    ),
  );

  // 4. 计算结果（实时）
  const resultPanel = el('div', { class: 'result', 'data-testid': 'result-panel' });
  app.append(el('section', { class: 'card' }, el('h2', {}, '④ 手轮该转到哪儿'), resultPanel));

  // 4.5 负载校核开关（只校核手轮带动的部分）
  const loadToggle = el('input', {
    type: 'checkbox',
    id: 'load-check-toggle',
    'data-testid': 'load-check-toggle',
  }) as HTMLInputElement;
  loadToggle.checked = state.loadCheck;
  const loadPanel = el('div', { class: 'load-panel', 'data-testid': 'load-panel' });
  loadToggle.addEventListener('change', () => {
    state.loadCheck = loadToggle.checked;
    refresh();
  });
  app.append(
    el(
      'section',
      { class: 'card' },
      el('h2', {}, '⑤ 负载校核（开关）'),
      el(
        'label',
        { class: 'row' },
        loadToggle,
        el(
          'span',
          {},
          '开启后，点「试转」或「转到可挂位置」都按当时的连接和录入值校核；不通过就暂停转动，刻度和连接照旧',
        ),
      ),
      el(
        'p',
        { class: 'hint' },
        '给每根轴填阻力矩（空着按 0），给每条已挂带填 A 端能传递的最大转矩；均可填非负分数（整数、小数或 a/b）。' +
          '校核把阻力矩与带上限按各轴相对手轮的速比精确折算到手轮，带可向任一端传力。',
      ),
      loadPanel,
    ),
  );

  // 5. 试转与挂带
  const deltaInput = el('input', {
    type: 'text',
    id: 'delta-input',
    'data-testid': 'delta-input',
    value: '1/4',
    size: '8',
  });
  const turnBtn = el('button', { type: 'button', 'data-testid': 'turn-btn' }, '试转');
  const gotoBtn = el('button', { type: 'button', 'data-testid': 'goto-btn' }, '转到可挂位置');
  const hangBtn = el('button', { type: 'button', class: 'primary', 'data-testid': 'hang-btn' }, '挂带');
  const msgPanel = el('div', { class: 'msg', 'data-testid': 'msg-panel' });

  /**
   * 开启负载校核时，转动前先按当时的连接和录入值校核。
   * 返回 true 表示可以转；false 表示已暂停转动（提示已发出，刻度和连接不动）。
   */
  function gateTurn(): boolean {
    if (!state.loadCheck) return true;
    const chk = checkLoad(state);
    if (chk.kind === 'ok') return true;
    if (chk.kind === 'off') return true;
    showMsg(chk.reason, 'err');
    return false;
  }

  turnBtn.addEventListener('click', () => {
    if (fieldErrors.size > 0) {
      showMsg('请先修正标红的输入', 'err');
      return;
    }
    let delta: Frac;
    try {
      delta = Frac.parse(deltaInput.value);
    } catch (e) {
      showMsg(`试转角度无效：${(e as Error).message}`, 'err');
      return;
    }
    if (!gateTurn()) {
      refresh();
      return;
    }
    const err = applyTurn(state, delta);
    if (err) {
      showMsg(err, 'err');
    } else {
      showMsg(`已试转 ${delta.toSignedString()} 圈：手轮组各轴联动，未连手轮的轴停在原刻度`, 'ok');
      syncPosInputs();
    }
    refresh();
  });
  gotoBtn.addEventListener('click', () => {
    if (!lastResult || lastResult.kind !== 'ok' || lastResult.theta.isZero()) return;
    if (!gateTurn()) {
      refresh();
      return;
    }
    const theta = lastResult.theta;
    const err = applyTurn(state, theta);
    if (err) {
      showMsg(err, 'err');
    } else {
      showMsg(`已把手轮向前转 ${theta} 圈到刻度 ${state.pos[state.hand]}，现在可以挂带`, 'ok');
      syncPosInputs();
    }
    refresh();
  });
  hangBtn.addEventListener('click', () => {
    if (fieldErrors.size > 0) {
      showMsg('请先修正标红的输入', 'err');
      return;
    }
    const res = tryHang(state);
    if (res.ok) {
      const hung = { ...state.pending };
      state.belts.push(hung);
      const extra =
        state.loadCheck && hung.limit === null
          ? `新挂上的带${state.belts.length}还没填 A 端最大转矩，请补填后再试转。`
          : '';
      showMsg(`已挂上 ${beltLabel(hung)}：挂带当刻各轴刻度照留，之后试转按新连接联动。${extra}`, 'ok');
      rebuildBelts();
    } else {
      showMsg(`拒挂 —— ${res.reason}。刻度和连接都照旧。`, 'err');
    }
    refresh();
  });
  deltaInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') turnBtn.click();
  });
  app.append(
    el(
      'section',
      { class: 'card' },
      el('h2', {}, '⑥ 试转与挂带'),
      el(
        'div',
        { class: 'row' },
        el('label', {}, '手轮转角（圈，可负）：'),
        deltaInput,
        turnBtn,
        gotoBtn,
        hangBtn,
      ),
      msgPanel,
    ),
  );

  // 6. 当前状态
  const svgWrap = el('div', { class: 'svg-wrap', 'data-testid': 'svg-wrap' });
  const statusBody = el('tbody', { 'data-testid': 'status-body' });
  app.append(
    el(
      'section',
      { class: 'card' },
      el('h2', {}, '⑦ 当前状态'),
      svgWrap,
      el(
        'table',
        { class: 'grid' },
        el(
          'thead',
          {},
          el(
            'tr',
            {},
            el('th', {}, '轴号'),
            el('th', {}, '刻度（分数）'),
            el('th', {}, '≈小数'),
            el('th', {}, '相对手轮速比'),
            el('th', {}, '备注'),
          ),
        ),
        statusBody,
      ),
    ),
  );

  // 说明 + 重置
  const resetBtn = el('button', { type: 'button', class: 'minor' }, '恢复示例数据');
  resetBtn.addEventListener('click', () => {
    state = defaultState();
    fieldErrors.clear();
    nSelect.value = String(state.n);
    loadToggle.checked = state.loadCheck;
    rebuildShaftTable();
    rebuildBelts();
    rebuildPending();
    showMsg('已恢复示例数据', 'ok');
    refresh();
  });
  app.append(
    el(
      'section',
      { class: 'card' },
      el(
        'details',
        {},
        el('summary', {}, '规则说明'),
        el(
          'ul',
          {},
          el('li', {}, '已挂带两端同向转动，转速与各自齿数成反比（ω∝1/齿数）；未连手轮的轴停在原刻度。'),
          el('li', {}, '对齿条件：待挂两轮各自「齿数×圈数」之差为整数。'),
          el('li', {}, '结果给出从当前位置起、向前不到一圈内最早的可挂位置（分数）。'),
          el('li', {}, '找不到时分两种：无法对齿（差值在一圈内始终不是整数），或挂后传动冲突（闭环路速比矛盾）。'),
          el('li', {}, '挂带当刻各轴刻度照留，之后按新连接试转；拒挂时刻度和连接都照旧。'),
          el(
            'li',
            {},
            '负载校核（可开关）：只校核手轮带动的轴。各轴阻力矩 × 该轴相对手轮速比、各已挂带 A 端最大转矩 × 其 A 端轴速比，精确折算到手轮；带可向任一端传力。',
          ),
          el(
            'li',
            {},
            '校核通过须能同时供足每根从动轴，且每条带都在上限内；供力不足时报出缺额最大的一组（组内总阻力 − 跨组各带上限之和）。组内有带没填上限则暂停转动、提示补填；校核不通过时刻度和连接照旧。',
          ),
        ),
      ),
      el('div', { class: 'row' }, resetBtn),
    ),
  );

  // ---------- 各区块渲染 ----------
  let posInputs: HTMLInputElement[] = [];

  function rebuildShaftTable(): void {
    shaftBody.innerHTML = '';
    posInputs = [];
    for (let i = 0; i < state.n; i++) {
      const input = el('input', {
        type: 'text',
        value: state.pos[i].toString(),
        'data-pos': String(i),
        size: '10',
      }) as HTMLInputElement;
      input.addEventListener('input', () => {
        try {
          state.pos[i] = Frac.parse(input.value);
          setError(`pos-${i}`, null);
          input.classList.remove('bad');
        } catch (e) {
          setError(`pos-${i}`, `轴${i + 1}刻度：${(e as Error).message}`);
          input.classList.add('bad');
        }
        refresh();
      });
      posInputs.push(input);
      const loadInput = el('input', {
        type: 'text',
        value: state.load[i].isZero() ? '' : state.load[i].toString(),
        'data-load': String(i),
        size: '10',
        placeholder: '0',
      }) as HTMLInputElement;
      loadInput.addEventListener('input', () => {
        try {
          state.load[i] = parseNonNegFrac(loadInput.value, '阻力矩');
          setError(`load-${i}`, null);
          loadInput.classList.remove('bad');
        } catch (e) {
          setError(`load-${i}`, `轴${i + 1}阻力矩：${(e as Error).message}`);
          loadInput.classList.add('bad');
        }
        refresh();
      });
      const radio = el('input', {
        type: 'radio',
        name: 'hand',
        'data-hand': String(i),
      }) as HTMLInputElement;
      radio.checked = i === state.hand;
      radio.addEventListener('change', () => {
        state.hand = i;
        refresh();
      });
      shaftBody.append(
        el(
          'tr',
          {},
          el('td', {}, `轴${i + 1}`),
          el('td', {}, input),
          el('td', {}, loadInput),
          el('td', {}, radio),
        ),
      );
    }
  }

  function syncPosInputs(): void {
    for (let i = 0; i < posInputs.length; i++) posInputs[i].value = state.pos[i].toString();
  }

  function beltRow(b: Belt, idx: number): HTMLElement {
    const selA = el('select', { 'data-belt': `${idx}-a` }, ...shaftOptions(b.a));
    const selB = el('select', { 'data-belt': `${idx}-b` }, ...shaftOptions(b.b));
    const taInput = el('input', { type: 'number', min: '1', step: '1', value: String(b.ta), 'data-belt': `${idx}-ta` }) as HTMLInputElement;
    const tbInput = el('input', { type: 'number', min: '1', step: '1', value: String(b.tb), 'data-belt': `${idx}-tb` }) as HTMLInputElement;
    const limitInput = el('input', {
      type: 'text',
      value: b.limit === null ? '' : b.limit.toString(),
      'data-belt': `${idx}-limit`,
      'data-testid': `belt-limit-${idx}`,
      size: '8',
      placeholder: '必填',
      title: 'A 端能传递的最大转矩（非负分数），开启负载校核后必填',
    }) as HTMLInputElement;
    selA.addEventListener('change', () => {
      b.a = Number(selA.value);
      validateBeltEnds(b, `belt-${idx}`);
      refresh();
    });
    selB.addEventListener('change', () => {
      b.b = Number(selB.value);
      validateBeltEnds(b, `belt-${idx}`);
      refresh();
    });
    taInput.addEventListener('input', () => {
      try {
        b.ta = parseTeeth(taInput.value);
        setError(`belt-${idx}-ta`, null);
        taInput.classList.remove('bad');
      } catch (e) {
        setError(`belt-${idx}-ta`, `第${idx + 1}条已挂带 A 端${(e as Error).message}`);
        taInput.classList.add('bad');
      }
      refresh();
    });
    tbInput.addEventListener('input', () => {
      try {
        b.tb = parseTeeth(tbInput.value);
        setError(`belt-${idx}-tb`, null);
        tbInput.classList.remove('bad');
      } catch (e) {
        setError(`belt-${idx}-tb`, `第${idx + 1}条已挂带 B 端${(e as Error).message}`);
        tbInput.classList.add('bad');
      }
      refresh();
    });
    limitInput.addEventListener('input', () => {
      if (limitInput.value.trim() === '') {
        b.limit = null;
        setError(`belt-${idx}-limit`, null);
        limitInput.classList.remove('bad');
      } else {
        try {
          b.limit = parseNonNegFrac(limitInput.value, `第${idx + 1}条已挂带 A 端上限`);
          setError(`belt-${idx}-limit`, null);
          limitInput.classList.remove('bad');
        } catch (e) {
          setError(`belt-${idx}-limit`, `第${idx + 1}条已挂带 A 端上限：${(e as Error).message}`);
          limitInput.classList.add('bad');
        }
      }
      refresh();
    });
    const delBtn = el('button', { type: 'button', class: 'minor danger' }, '删除');
    delBtn.addEventListener('click', () => {
      state.belts.splice(idx, 1);
      // 删除后行号变化，清掉所有已挂带相关的输入错误再重新校验
      for (const k of [...fieldErrors.keys()]) {
        if (k.startsWith('belt-')) fieldErrors.delete(k);
      }
      state.belts.forEach((b, i) => validateBeltEnds(b, `belt-${i}`));
      rebuildBelts();
      refresh();
    });
    return el(
      'div',
      { class: 'row belt-row' },
      el('span', { class: 'tag', style: `background:${BELT_COLORS[idx % BELT_COLORS.length]}` }, `带${idx + 1}`),
      selA,
      el('label', {}, '齿数'),
      taInput,
      el('span', {}, '—'),
      selB,
      el('label', {}, '齿数'),
      tbInput,
      el('label', {}, 'A端最大转矩'),
      limitInput,
      delBtn,
    );
  }

  function validateBeltEnds(b: Belt, key: string): void {
    if (b.a === b.b) setError(key, '带的两端不能是同一根轴');
    else setError(key, null);
  }

  function rebuildBelts(): void {
    beltsWrap.innerHTML = '';
    if (state.belts.length === 0) beltsWrap.append(el('p', { class: 'hint' }, '（暂无已挂带）'));
    state.belts.forEach((b, i) => beltsWrap.append(beltRow(b, i)));
  }

  function rebuildPending(): void {
    pendingWrap.innerHTML = '';
    const p = state.pending;
    const selA = el('select', { 'data-testid': 'pend-a' }, ...shaftOptions(p.a));
    const selB = el('select', { 'data-testid': 'pend-b' }, ...shaftOptions(p.b));
    const taInput = el('input', { type: 'number', min: '1', step: '1', value: String(p.ta), 'data-testid': 'pend-ta' }) as HTMLInputElement;
    const tbInput = el('input', { type: 'number', min: '1', step: '1', value: String(p.tb), 'data-testid': 'pend-tb' }) as HTMLInputElement;
    selA.addEventListener('change', () => {
      p.a = Number(selA.value);
      validateBeltEnds(p, 'pend');
      refresh();
    });
    selB.addEventListener('change', () => {
      p.b = Number(selB.value);
      validateBeltEnds(p, 'pend');
      refresh();
    });
    taInput.addEventListener('input', () => {
      try {
        p.ta = parseTeeth(taInput.value);
        setError('pend-ta', null);
        taInput.classList.remove('bad');
      } catch (e) {
        setError('pend-ta', `待挂带 A 端${(e as Error).message}`);
        taInput.classList.add('bad');
      }
      refresh();
    });
    tbInput.addEventListener('input', () => {
      try {
        p.tb = parseTeeth(tbInput.value);
        setError('pend-tb', null);
        tbInput.classList.remove('bad');
      } catch (e) {
        setError('pend-tb', `待挂带 B 端${(e as Error).message}`);
        tbInput.classList.add('bad');
      }
      refresh();
    });
    pendingWrap.append(
      el(
        'div',
        { class: 'row belt-row' },
        el('span', { class: 'tag pending-tag' }, '待挂'),
        selA,
        el('label', {}, '齿数'),
        taInput,
        el('span', {}, '—'),
        selB,
        el('label', {}, '齿数'),
        tbInput,
      ),
    );
  }

  function showMsg(text: string, kind: 'ok' | 'err' | 'warn'): void {
    msgPanel.textContent = text;
    msgPanel.className = `msg show ${kind}`;
  }

  // ---------- 实时刷新：结果、状态表、示意图 ----------
  function refresh(): void {
    // 结果面板
    resultPanel.innerHTML = '';
    if (fieldErrors.size > 0) {
      lastResult = null;
      resultPanel.append(
        el('div', { class: 'verdict warn' }, '⚠️ 请先修正输入：'),
        el(
          'ul',
          {},
          ...[...fieldErrors.values()].map((m) => el('li', {}, m)),
        ),
      );
    } else {
      const res = solve(state);
      lastResult = res;
      resultPanel.append(renderResult(res));
    }

    // 按钮状态
    gotoBtn.toggleAttribute(
      'disabled',
      !(lastResult && lastResult.kind === 'ok' && !lastResult.theta.isZero()),
    );
    hangBtn.toggleAttribute('disabled', fieldErrors.size > 0);

    // 状态表
    statusBody.innerHTML = '';
    const { r, error } = computeRatios(state.n, state.hand, state.belts);
    for (let i = 0; i < state.n; i++) {
      const ri = r[i];
      const note =
        i === state.hand ? '手轮' : ri !== null ? '连手轮，随手轮转' : '未连手轮，停在原刻度';
      statusBody.append(
        el(
          'tr',
          { class: i === state.hand ? 'hand-row' : '' },
          el('td', {}, `轴${i + 1}`),
          el('td', { 'data-testid': `status-pos-${i}` }, state.pos[i].toString()),
          el('td', {}, state.pos[i].toDecimal()),
          el('td', {}, ri === null ? '—' : ri.toString()),
          el('td', {}, note),
        ),
      );
    }
    if (error) {
      statusBody.append(
        el('tr', {}, el('td', { colspan: '5', class: 'conflict-cell' }, `⚠️ ${error}`)),
      );
    }

    // 示意图
    svgWrap.innerHTML = renderSvg(r);

    // 负载校核面板（开关关闭时折叠不显示）
    renderLoadPanel();
  }

  function renderLoadPanel(): void {
    loadPanel.innerHTML = '';
    if (!state.loadCheck) {
      loadPanel.append(el('p', { class: 'hint' }, '校核已关闭：试转与转到可挂位置不做负载校核。'));
      return;
    }
    const chk: LoadCheckResult = checkLoad(state);
    if (chk.kind === 'off') return;
    if (chk.kind === 'conflict' || chk.kind === 'missing') {
      loadPanel.append(
        el('div', { class: 'load-verdict warn', 'data-testid': 'load-warn' }, '⏸️ 转动将暂停'),
        el('p', {}, chk.reason),
      );
      return;
    }
    if (chk.kind === 'short') {
      const items: Node[] = [
        el(
          'div',
          { class: 'load-verdict err', 'data-testid': 'load-short' },
          `⛔ 供力不足：最大缺额 = ${chk.deficit}（折算到手轮）`,
        ),
        el('p', {}, chk.reason),
        el(
          'ul',
          {},
          el(
            'li',
            {},
            `缺额最大的一组：${chk.group.map((i) => `轴${i + 1}`).join('、')}；` +
              `组内总阻力（折算手轮）= ${chk.groupDemand}`,
          ),
          el(
            'li',
            {},
            chk.crossing.length > 0
              ? `跨组各带上限之和 = ${chk.crossing
                  .map((c) => `带${c.belt + 1}:${c.capacity}`)
                  .join(' + ')} = ${chk.groupDemand.sub(chk.deficit)}`
              : '该组没有带与组外相连，跨组各带上限之和 = 0',
          ),
        ),
      ];
      loadPanel.append(...items);
      return;
    }
    // ok
    const nonzeroDemand = chk.demands.filter((d) => !d.demand.isZero());
    const nonzeroCap = chk.capacities.filter((c) => !c.capacity.isZero());
    loadPanel.append(
      el(
        'div',
        { class: 'load-verdict ok', 'data-testid': 'load-ok' },
        `✅ 校核通过：手轮需提供的总阻力矩（折算到手轮）= ${chk.total}`,
      ),
      el(
        'ul',
        {},
        el(
          'li',
          {},
          nonzeroDemand.length > 0
            ? `各轴折算阻力：${nonzeroDemand
                .map((d) => `轴${d.shaft + 1} → ${d.demand}`)
                .join('，')}`
            : '各轴阻力矩均为 0，折算阻力为 0',
        ),
        el(
          'li',
          {},
          nonzeroCap.length > 0
            ? `各带折算上限（A 端转矩 × A 端轴速比）：${nonzeroCap
                .map((c) => `带${c.belt + 1} → ${c.capacity}`)
                .join('，')}`
            : '各带 A 端上限均为 0，折算通过能力为 0',
        ),
      ),
    );
  }

  function renderResult(res: SolveResult): HTMLElement {
    const p = state.pending;
    switch (res.kind) {
      case 'ok': {
        const title =
          res.theta.sign() === 0
            ? '✅ 当前位置即可挂带（无需再转）'
            : `🎯 手轮向前转 ${res.theta} 圈（≈${res.theta.toDecimal()} 圈），到刻度 ${res.handTarget}`;
        return el(
          'div',
          { class: 'verdict ok' },
          el('div', { class: 'big', 'data-testid': 'verdict-ok' }, title),
          el(
            'ul',
            {},
            el(
              'li',
              {},
              `轴${p.a + 1}：刻度 ${res.posA}，齿数×圈数 = ${p.ta}×${res.posA} = ${res.posA.mul(Frac.of(p.ta))}`,
            ),
            el(
              'li',
              {},
              `轴${p.b + 1}：刻度 ${res.posB}，齿数×圈数 = ${p.tb}×${res.posB} = ${res.posB.mul(Frac.of(p.tb))}`,
            ),
            el('li', {}, `差 = ${res.diff}，是整数 ✓ 对齿`),
            el('li', { class: 'hint' }, '这是从当前位置起、向前不到一圈内最早的可挂位置。'),
          ),
        );
      }
      case 'no-align':
        return el(
          'div',
          { class: 'verdict err' },
          el('div', { class: 'big', 'data-testid': 'verdict-noalign' }, '❌ 无法对齿'),
          el('p', {}, res.reason),
        );
      case 'conflict':
        return el(
          'div',
          { class: 'verdict err' },
          el('div', { class: 'big', 'data-testid': 'verdict-conflict' }, '❌ 挂后传动冲突'),
          el('p', {}, res.reason),
        );
      case 'invalid':
        return el(
          'div',
          { class: 'verdict warn' },
          el('div', { class: 'big', 'data-testid': 'verdict-invalid' }, '⚠️ 无法计算'),
          el('p', {}, res.reason),
        );
    }
  }

  function renderSvg(r: (Frac | null)[]): string {
    const n = state.n;
    const R = 34;
    const gap = 120;
    const width = Math.max(n * gap, 240);
    const belts = state.belts;
    const m = belts.length + 1; // 含待挂带
    const topSpace = 24 + m * 18;
    const cy = topSpace + R;
    const height = cy + R + 34;
    const cx = (i: number) => gap / 2 + i * gap + (width - n * gap) / 2;

    const parts: string[] = [];
    parts.push(`<svg viewBox="0 0 ${width} ${height}" width="100%" role="img" aria-label="轴与带示意图">`);

    // 带（弧线，画在刻度盘后面）
    const arc = (x1: number, x2: number, h: number, color: string, dash: boolean, label: string) => {
      const [a, b] = x1 < x2 ? [x1, x2] : [x2, x1];
      const mid = (a + b) / 2;
      parts.push(
        `<path d="M ${a} ${cy} Q ${mid} ${cy - 2 * h} ${b} ${cy}" fill="none" stroke="${color}" stroke-width="3" ${dash ? 'stroke-dasharray="7 5"' : ''}/>`,
        `<text x="${mid}" y="${cy - h - 6}" text-anchor="middle" font-size="12" fill="${color}">${label}</text>`,
      );
    };
    belts.forEach((b, i) => {
      arc(cx(b.a), cx(b.b), 20 + i * 18, BELT_COLORS[i % BELT_COLORS.length], false, `${b.ta}↔${b.tb}齿`);
    });
    const p = state.pending;
    arc(cx(p.a), cx(p.b), 20 + belts.length * 18, '#dc2626', true, `待挂 ${p.ta}↔${p.tb}齿`);

    // 刻度盘
    for (let i = 0; i < n; i++) {
      const x = cx(i);
      const frac = state.pos[i].fracPart();
      const ang = Number(frac.n) / Number(frac.d) * 2 * Math.PI;
      const mx = x + (R - 6) * Math.sin(ang);
      const my = cy - (R - 6) * Math.cos(ang);
      const isHand = i === state.hand;
      const dim = r[i] === null && !isHand;
      parts.push(
        `<circle cx="${x}" cy="${cy}" r="${R}" fill="${dim ? '#f1f5f9' : '#fff'}" stroke="${isHand ? '#dc2626' : '#475569'}" stroke-width="${isHand ? 3 : 2}"/>`,
        `<line x1="${x}" y1="${cy - R}" x2="${x}" y2="${cy - R + 7}" stroke="#94a3b8" stroke-width="2"/>`,
        `<line x1="${x}" y1="${cy}" x2="${mx.toFixed(1)}" y2="${my.toFixed(1)}" stroke="#dc2626" stroke-width="3" stroke-linecap="round"/>`,
        `<text x="${x}" y="${cy + R + 16}" text-anchor="middle" font-size="12" fill="#334155">轴${i + 1}${isHand ? '（手轮）' : ''} ${state.pos[i].toString()}</text>`,
      );
    }
    parts.push('</svg>');
    return parts.join('');
  }

  // ---------- 初始渲染 ----------
  rebuildShaftTable();
  rebuildBelts();
  rebuildPending();
  refresh();
}
