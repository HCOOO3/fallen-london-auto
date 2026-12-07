// ==UserScript==
// @name         Fallen London · 自动行动器
// @namespace    https://local.dsh/fl-auto
// @version      1.2.0
// @description  在页面内自动选择 storylet 分支并点击，消耗行动刷资源。带随机延迟、行动数保护、关键词黑白名单、急停开关
// @match        https://www.fallenlondon.com/*
// @run-at       document-idle
// @grant        none
// @updateURL    https://raw.githubusercontent.com/HCOOO3/fallen-london-auto/main/fallen-london-auto.user.js
// @downloadURL  https://raw.githubusercontent.com/HCOOO3/fallen-london-auto/main/fallen-london-auto.user.js
// ==/UserScript==

(function () {
  'use strict';

  /* ============================ 配置 ============================ */

  const VERSION = '1.2.0';
  const STORE_KEY = 'fl_auto_cfg_v1';

  const DEFAULTS = {
    enabled: false,        // 是否运行
    minDelay: 1500,        // 两次点击之间的最小间隔 (ms)
    maxDelay: 4000,        // 最大间隔 (ms)，实际取区间内随机值
    stopAtActions: 1,      // 行动数低于此值就停下来等恢复
    maxRuns: 0,            // 本次最多执行多少次，0 = 不限
    mode: 'blacklist',     // blacklist = 跳过含关键词的；whitelist = 只点含关键词的
    list: [],              // 关键词列表（匹配 storylet 标题 + 分支标题）
    skipLocked: true,      // 跳过锁定 / Fate 锁定 / 半透明的分支
    handleOnwards: true,   // 结果页自动点 "Onwards" 继续
    dryRun: false,         // 演练模式：只记录不点击
    maxErrors: 5,          // 连续失败多少次后自动暂停
    pollWhenIdle: 20000    // 无可用分支 / 等行动时的轮询间隔 (ms)
  };

  function loadCfg() {
    try {
      return JSON.parse(localStorage.getItem(STORE_KEY) || '{}') || {};
    } catch (e) {
      return {};
    }
  }

  function saveCfg() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(cfg));
    } catch (e) { /* ignore */ }
  }

  const cfg = Object.assign({}, DEFAULTS, loadCfg());

  const state = {
    runs: 0,
    errors: 0,
    lastStatus: '',
    busy: false,
    startedAt: 0
  };

  /* ============================ 工具 ============================ */

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function randDelay() {
    const lo = Math.max(300, Number(cfg.minDelay) || 1500);
    const hi = Math.max(lo, Number(cfg.maxDelay) || lo);
    return Math.round(lo + Math.random() * (hi - lo));
  }

  function txt(el) {
    return (el && el.textContent ? el.textContent : '').replace(/\s+/g, ' ').trim();
  }

  function visible(el) {
    if (!el || !el.getBoundingClientRect) return false;
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return false;
    const st = getComputedStyle(el);
    return st.visibility !== 'hidden' && st.display !== 'none' && st.opacity !== '0';
  }

  /**
   * 只发 click，让 React 自己的事件系统处理。
   * 不要额外派发 mousedown/pointerdown，避免同一次点击被计两次（会多消耗行动）。
   */
  function clickEl(el) {
    if (!el) return;
    el.click();
  }

  /**
   * 分支真正触发行动的是里面的 GO 按钮（class button--primary / js-tt），
   * 点分支容器或图标卡片不会有任何反应。没有 GO 时才退回容器本身。
   */
  function branchActionEl(el) {
    if (!el) return null;
    const btn = el.querySelector('button.button--primary, button.js-tt.button--primary, button.button--primary.js-tt');
    if (btn && visible(btn) && !btn.disabled) return btn;
    return el;
  }

  /* ============================ 页面读取 ============================ */

  /**
   * 行动数。返回 { current, max, raw } 或 null。
   * 实际结构：<section class="player-actions">行动：33 / 33 下一个行动于 09:39</section>
   * 因此优先匹配 "数字 / 数字"，不能取第一个数字。
   */
  function readActions() {
    const sels = [
      'section.player-actions', '.player-actions',
      '.js-action-count', '.action__count__item'
    ];
    for (const sel of sels) {
      for (const el of document.querySelectorAll(sel)) {
        const raw = txt(el);
        if (!raw) continue;
        const frac = raw.match(/(\d+)\s*(?:\/|of|／)\s*(\d+)/i);
        if (frac) {
          return { current: parseInt(frac[1], 10), max: parseInt(frac[2], 10), raw };
        }
        const one = raw.match(/\d+/);
        if (one) {
          return { current: parseInt(one[0], 10), max: null, raw };
        }
      }
    }
    return null;
  }

  /** 结果页的出口按钮容器 */
  function exitContainer() {
    return document.querySelector('.buttons--storylet-exit-options');
  }

  /**
   * 结果页的"继续"按钮。
   * 兼容翻译插件把 Onwards 译成"继续"，同时严格排除 "Try again"（会烧 Second Chance）。
   */
  function findOnwards() {
    const c = exitContainer();
    if (!c) return null;
    const btns = Array.from(c.querySelectorAll('button')).filter(visible);
    const isRetry = (t) => /try\s*again|retry|再试|重试|再尝试|重新尝试|再挑战/i.test(t);
    const isGo = (t) => /onwards|continue|go\s*on|继续|前进|下一步|往下/i.test(t);

    const hit = btns.find((b) => {
      const t = txt(b);
      return isGo(t) && !isRetry(t);
    });
    if (hit) return hit;

    // 兜底：出口区只剩一个非"重试"的按钮，那它必然是继续
    const rest = btns.filter((b) => !isRetry(txt(b)));
    return rest.length === 1 ? rest[0] : null;
  }

  /** 这个标题元素是不是"故事标题"（排除分支标题与难度提示） */
  function isStoryletHead(el) {
    if (!el) return false;
    const cls = String(el.className || '');
    if (/branch/i.test(cls)) return false;        // 分支自身标题（branch / branch__title 都算）
    if (/challenge/i.test(cls)) return false;     // "A modest challenge" 这类难度行
    if (/^H1$/i.test(el.tagName)) return true;
    return /media__heading|storylet__heading|storylet-root__heading/.test(cls);
  }

  /**
   * 向上逐层找"紧邻的前一个故事标题"。
   * 注意要跳过分支标题：分支的 H2 就在下一个分支前面，不筛掉就会错位一格。
   */
  function nearestPrecedingHeading(el) {
    let p = el;
    for (let i = 0; i < 10 && p; i++) {
      let s = p.previousElementSibling;
      let hops = 0;
      while (s && hops < 10) {
        if (isStoryletHead(s)) {
          const t = txt(s);
          if (t) return t;
        }
        if (s.querySelector) {
          const inner = Array.from(s.querySelectorAll('h1, h2, h3, h4, .media__heading, .storylet__heading'))
            .find(isStoryletHead);
          if (inner && txt(inner)) return txt(inner);
        }
        s = s.previousElementSibling;
        hops++;
      }
      p = p.parentElement;
    }
    return '';
  }

  /**
   * 分支所属故事标题。
   * 实际结构里分支直接挂在 .tab-content__bordered-container 下，没有 .storylet-root__card 包裹，
   * 所以要一路向上找，最后退回到主列里的第一个标题。
   */
  function storyletTitleOf(branch) {
    // 1) 有明确包裹层时直接取
    let p = branch;
    for (let i = 0; i < 10 && p; i++) {
      if (p.classList && (p.classList.contains('storylet-root__card') || p.classList.contains('storylet'))) {
        const h = Array.from(p.querySelectorAll('h1, h2, h3, .media__heading, .storylet__heading, .storylet-root__heading'))
          .find(isStoryletHead);
        if (h && txt(h)) return txt(h);
      }
      p = p.parentElement;
    }
    // 2) 前一个非分支标题（当前页面实际走的是这条路）
    const near = nearestPrecedingHeading(branch);
    if (near) return near;
    // 3) 最后退路：作用域内第一个真正的故事标题
    const scope = branch.closest('.tab-content, .col-primary, main, .content') || document.body;
    const cand = Array.from(scope.querySelectorAll('h1, h2, .media__heading, .storylet__heading')).find(isStoryletHead);
    return cand ? txt(cand) : '';
  }

  function branchTitleOf(branch) {
    const t = branch.querySelector('.branch__title');
    return txt(t) || txt(branch).slice(0, 120);
  }

  /** 收集当前页所有可点的分支 */
  function collectBranches() {
    const nodes = Array.from(document.querySelectorAll('[data-branch-id].media--branch'));
    return nodes.filter((el) => {
      if (!visible(el)) return false;
      if (cfg.skipLocked) {
        if (el.classList.contains('media--locked')) return false;
        if (el.classList.contains('media--fate-locked')) return false;
        if (el.classList.contains('media--semi-transparent')) return false;
        // 内部带锁图标的也跳过
        if (el.querySelector('.fa-lock, .lock-icon, [class*="locked"]')) return false;
      }
      return true;
    }).map((el) => ({
      el,
      id: el.getAttribute('data-branch-id'),
      storylet: storyletTitleOf(el),
      branch: branchTitleOf(el)
    }));
  }

  /** 关键词匹配 */
  function matches(item) {
    const hay = (item.storylet + ' ' + item.branch).toLowerCase();
    const list = (cfg.list || []).map((s) => String(s).toLowerCase()).filter(Boolean);
    if (!list.length) return false;
    return list.some((k) => hay.includes(k));
  }

  function pickBranch(items) {
    if (!items.length) return null;
    if (cfg.mode === 'whitelist') {
      return items.find((it) => matches(it)) || null;
    }
    return items.find((it) => !matches(it)) || null;
  }

  /** 页面状态指纹，用于判断点击后有没有反应 */
  function signature() {
    const exits = document.querySelectorAll('.buttons--storylet-exit-options button').length;
    const branches = document.querySelectorAll('[data-branch-id].media--branch').length;
    const cards = document.querySelectorAll('[data-branch-id].storylet').length;
    const acts = txt(document.querySelector('section.player-actions, .player-actions, .js-action-count'));
    return [exits, branches, cards, acts].join('|');
  }

  /** 等待页面发生变化 */
  function waitForChange(before, timeoutMs) {
    return new Promise((resolve) => {
      let done = false;
      const obs = new MutationObserver(() => {
        if (signature() !== before) {
          setTimeout(() => finish(true), 250);
        }
      });
      const tm = setTimeout(() => finish(false), timeoutMs || 12000);
      function finish(ok) {
        if (done) return;
        done = true;
        clearTimeout(tm);
        try { obs.disconnect(); } catch (e) { /* ignore */ }
        resolve(ok);
      }
      obs.observe(document.body, {
        childList: true, subtree: true, characterData: true, attributes: true
      });
    });
  }

  /* ============================ 主循环 ============================ */

  let loopTimer = null;

  function schedule(ms, immediate) {
    if (loopTimer) clearTimeout(loopTimer);
    loopTimer = setTimeout(tick, immediate ? 0 : ms);
  }

  async function tick() {
    if (!cfg.enabled) { schedule(800); return; }
    if (state.busy) { schedule(500); return; }

    state.busy = true;
    try {
      // 0. 页面未就绪 / 未登录
      if (!document.querySelector('.storylet-root__card, [data-branch-id], .buttons--storylet-exit-options')) {
        setStatus('等待页面就绪（或未登录）');
        state.busy = false;
        schedule(3000);
        return;
      }

      // 0.5 意外的弹窗 → 立即暂停，交给人工处理
      const modal = Array.from(document.querySelectorAll('.modal__overlay, .modal')).find(visible);
      if (modal) {
        setStatus('检测到弹窗，已自动暂停');
        log('⚠ 检测到弹窗，暂停（请手动处理后点开始）');
        stop();
        state.busy = false;
        schedule(2000);
        return;
      }

      // 1. 结果页 → 点 Onwards 清场
      if (cfg.handleOnwards) {
        const onw = findOnwards();
        if (onw) {
          setStatus('结果页 → Onwards');
          const sig = signature();
          if (cfg.dryRun) {
            log('[演练] 会点 Onwards');
            await sleep(randDelay());
          } else {
            clickEl(onw);
            await waitForChange(sig, 8000);
            await sleep(400 + Math.random() * 500);
          }
          state.busy = false;
          schedule(randDelay());
          return;
        }
      }

      // 2. 行动数保护
      const acts = readActions();
      if (!acts) {
        if (!state.warnedNoActions) {
          state.warnedNoActions = true;
          log('⚠ 读不到行动数，行动保护暂时失效');
        }
      } else if (acts.current < Number(cfg.stopAtActions)) {
        setStatus(`行动 ${acts.current}/${acts.max == null ? '?' : acts.max} < ${cfg.stopAtActions}，等待恢复`);
        state.busy = false;
        schedule(Math.max(20000, Number(cfg.pollWhenIdle) || 20000));
        return;
      }

      if (Number(cfg.maxRuns) > 0 && state.runs >= Number(cfg.maxRuns)) {
        setStatus(`已达上限 ${cfg.maxRuns} 次，自动暂停`);
        stop();
        state.busy = false;
        schedule(1000);
        return;
      }

      // 3. 选分支
      const items = collectBranches();
      if (!items.length) {
        setStatus('当前页没有可点分支，等待中');
        state.busy = false;
        schedule(Number(cfg.pollWhenIdle) || 20000);
        return;
      }

      const target = pickBranch(items);
      if (!target) {
        setStatus(`没有符合规则的可用分支（共 ${items.length} 个）`);
        state.busy = false;
        schedule(3000);
        return;
      }

      // 4. 点击
      const label = (target.storylet ? target.storylet + ' / ' : '') + target.branch;
      if (cfg.dryRun) {
        log(`[演练] 会点: ${label}`);
        state.runs++;
        state.busy = false;
        schedule(randDelay());
        return;
      }

      setStatus('执行: ' + label);
      const sig = signature();
      clickEl(branchActionEl(target.el) || target.el);
      const changed = await waitForChange(sig, 15000);

      if (!changed) {
        state.errors++;
        log(`⚠ 点击无反应 (${state.errors}/${cfg.maxErrors}): ${label}`);
        if (state.errors >= Number(cfg.maxErrors)) {
          log('连续失败过多，已自动暂停');
          stop();
        }
        state.busy = false;
        schedule(2000);
        return;
      }

      state.errors = 0;
      state.runs++;
      log(`✓ [${state.runs}] ${label}`);
      state.busy = false;
      schedule(randDelay());
    } catch (e) {
      state.errors++;
      log('✗ 异常: ' + (e && e.message ? e.message : e));
      if (state.errors >= Number(cfg.maxErrors)) stop();
      state.busy = false;
      schedule(2000);
    }
  }

  /* ============================ 控制 ============================ */

  function start() {
    cfg.enabled = true;
    state.errors = 0;
    state.startedAt = Date.now();
    saveCfg();
    log('▶ 开始');
    schedule(300, true);
    render();
  }

  function stop() {
    cfg.enabled = false;
    saveCfg();
    log('⏸ 暂停');
    render();
  }

  function toggle() {
    cfg.enabled ? stop() : start();
  }

  /* ============================ 日志 & 面板 ============================ */

  const logLines = [];

  function log(msg) {
    const t = new Date().toTimeString().slice(0, 8);
    logLines.push(`[${t}] ${msg}`);
    if (logLines.length > 200) logLines.shift();
    console.log('[FL-AUTO]', msg);
    const box = document.getElementById('fla-log');
    if (box) {
      box.textContent = logLines.slice(-12).join('\n');
      box.scrollTop = box.scrollHeight;
    }
  }

  function setStatus(s) {
    state.lastStatus = s;
    const el = document.getElementById('fla-status');
    if (el) el.textContent = s;
  }

  function render() {
    const b = document.getElementById('fla-toggle');
    if (b) {
      b.textContent = cfg.enabled ? '⏸ 暂停' : '▶ 开始';
      b.className = 'fla-btn ' + (cfg.enabled ? 'fla-on' : '');
    }
    const c = document.getElementById('fla-count');
    if (c) c.textContent = `次数 ${state.runs}`;
    setStatus(state.lastStatus || (cfg.enabled ? '运行中' : '已停止'));
  }

  function buildPanel() {
    if (document.getElementById('fla-panel')) return;

    const css = `
      #fla-panel{position:fixed;right:12px;bottom:12px;width:320px;z-index:2147483000;
        background:#12100e;color:#e6dcc8;border:1px solid #4a3f2e;border-radius:8px;
        font:12px/1.45 "Segoe UI",system-ui,sans-serif;box-shadow:0 8px 28px rgba(0,0,0,.55);
        overflow:hidden;opacity:.97}
      #fla-panel .fla-hd{display:flex;align-items:center;gap:8px;padding:7px 10px;
        background:#1c1813;border-bottom:1px solid #3a3226;cursor:default;user-select:none}
      #fla-panel .fla-hd b{font-size:12.5px;color:#e8c87a;font-weight:600;flex:1}
      #fla-panel .fla-bd{padding:8px 10px;display:flex;flex-direction:column;gap:7px}
      #fla-status{color:#9fb8a0;min-height:16px;word-break:break-all}
      #fla-log{margin:0;padding:6px 7px;height:120px;overflow:auto;background:#0a0908;
        border:1px solid #2a2419;border-radius:4px;color:#b9ad95;white-space:pre-wrap;
        font:11px/1.4 ui-monospace,Consolas,monospace}
      .fla-btn{cursor:pointer;border:1px solid #5a4a2c;background:#3a2f1c;color:#f0e2bd;
        border-radius:5px;padding:4px 10px;font-size:12px}
      .fla-btn:hover{background:#4a3b22}
      .fla-on{background:#6b2424;border-color:#9a3a3a}
      .fla-row{display:flex;align-items:center;gap:6px}
      .fla-row label{color:#a08f74;min-width:74px}
      .fla-row input,.fla-row select{flex:1;min-width:0;background:#0d0b09;color:#dcd0b8;
        border:1px solid #332b1f;border-radius:4px;padding:3px 5px;font-size:11.5px}
      .fla-row input[type=checkbox]{flex:none;width:auto}
      .fla-list{width:100%;height:52px;resize:vertical;background:#0d0b09;color:#dcd0b8;
        border:1px solid #332b1f;border-radius:4px;padding:4px 5px;font-size:11px;
        font-family:ui-monospace,Consolas,monospace}
      #fla-minbar{position:fixed;right:12px;bottom:12px;z-index:2147483000;display:none;
        background:#1c1813;color:#e8c87a;border:1px solid #4a3f2e;border-radius:8px;
        padding:6px 10px;font:12px "Segoe UI",sans-serif;cursor:pointer}
      .fla-tip{color:#6f6449;font-size:10.5px}
    `;
    const st = document.createElement('style');
    st.textContent = css;
    document.head.appendChild(st);

    const p = document.createElement('div');
    p.id = 'fla-panel';
    p.innerHTML = `
      <div class="fla-hd">
        <b>FL 自动行动器 <small style="color:#7d6f52;font-weight:400">v${VERSION}</small></b>
        <span id="fla-count" style="color:#7d6f52">次数 0</span>
        <button id="fla-toggle" class="fla-btn">▶ 开始</button>
        <button id="fla-min-btn" class="fla-btn" title="收起">—</button>
      </div>
      <div class="fla-bd">
        <div id="fla-status">已停止</div>
        <div class="fla-row"><label>延迟 ms</label>
          <input id="fla-min" type="number" value="${cfg.minDelay}">
          <span style="color:#6f6449">~</span>
          <input id="fla-max" type="number" value="${cfg.maxDelay}">
        </div>
        <div class="fla-row"><label>停在行动</label>
          <input id="fla-stop" type="number" value="${cfg.stopAtActions}">
          <label style="min-width:44px">上限次</label>
          <input id="fla-maxruns" type="number" value="${cfg.maxRuns}">
        </div>
        <div class="fla-row"><label>规则</label>
          <select id="fla-mode">
            <option value="blacklist">黑名单（跳过）</option>
            <option value="whitelist">白名单（只点）</option>
          </select>
        </div>
        <div>
          <div class="fla-tip">关键词（每行一个，匹配故事/分支标题）</div>
          <textarea id="fla-list" class="fla-list" placeholder="例如：&#10;Send&#10;Ask&#10;Menace"></textarea>
        </div>
        <div class="fla-row">
          <label style="min-width:auto"><input id="fla-dry" type="checkbox"> 演练</label>
          <label style="min-width:auto"><input id="fla-locked" type="checkbox"> 跳过锁定</label>
          <button id="fla-save" class="fla-btn">保存设置</button>
        </div>
        <pre id="fla-log"></pre>
        <div class="fla-tip">热键 Alt+Shift+F 开始/暂停 · 自动保存</div>
      </div>`;
    document.body.appendChild(p);

    const minBar = document.createElement('div');
    minBar.id = 'fla-minbar';
    minBar.textContent = 'FL 自动 ▸';
    document.body.appendChild(minBar);

    // 回填
    document.getElementById('fla-mode').value = cfg.mode;
    document.getElementById('fla-dry').checked = !!cfg.dryRun;
    document.getElementById('fla-locked').checked = !!cfg.skipLocked;
    document.getElementById('fla-list').value = (cfg.list || []).join('\n');

    document.getElementById('fla-toggle').addEventListener('click', toggle);
    document.getElementById('fla-save').addEventListener('click', () => {
      cfg.minDelay = Number(document.getElementById('fla-min').value) || 1500;
      cfg.maxDelay = Number(document.getElementById('fla-max').value) || cfg.minDelay;
      cfg.stopAtActions = Number(document.getElementById('fla-stop').value) || 0;
      cfg.maxRuns = Number(document.getElementById('fla-maxruns').value) || 0;
      cfg.mode = document.getElementById('fla-mode').value;
      cfg.dryRun = document.getElementById('fla-dry').checked;
      cfg.skipLocked = document.getElementById('fla-locked').checked;
      cfg.list = document.getElementById('fla-list').value
        .split('\n').map((s) => s.trim()).filter(Boolean);
      saveCfg();
      log('设置已保存');
    });

    document.getElementById('fla-min-btn').addEventListener('click', () => {
      p.style.display = 'none';
      minBar.style.display = 'block';
    });
    minBar.addEventListener('click', () => {
      minBar.style.display = 'none';
      p.style.display = 'block';
    });

    render();
  }

  /* ============================ 调试接口 ============================ */

  function dump() {
    const acts = readActions();
    const info = {
      version: VERSION,
      url: location.href,
      actions: acts,
      rawActionText: acts ? acts.raw : txt(document.querySelector('section.player-actions')),
      exitButtons: Array.from((exitContainer() || document.createElement('div')).querySelectorAll('button')).map(txt),
      onwards: (function () { const b = findOnwards(); return b ? txt(b) : null; })(),
      branchCount: document.querySelectorAll('[data-branch-id]').length,
      branches: collectBranches().map((b) => ({ id: b.id, storylet: b.storylet, branch: b.branch })),
      titleCandidates: Array.from(document.querySelectorAll('.col-primary h1, .col-primary h2, .col-primary h3, .media__heading, .storylet__heading, .tab-content__heading'))
        .slice(0, 6).map((e) => e.tagName + '.' + String(e.className).slice(0, 40) + ' :: ' + txt(e).slice(0, 60)),
      signature: signature(),
      cfg
    };
    console.log('[FL-AUTO] dump', JSON.stringify(info, null, 2));
    log(`dump: 行动 ${acts ? acts.current + '/' + acts.max : '未知'} · 可点分支 ${info.branches.length}`);
    return info;
  }

  window.flAuto = {
    start, stop, toggle, dump,
    get cfg() { return cfg; },
    get state() { return state; },
    log
  };

  /* ============================ 启动 ============================ */

  document.addEventListener('keydown', (e) => {
    if (e.altKey && e.shiftKey && (e.key === 'F' || e.key === 'f')) {
      e.preventDefault();
      toggle();
    }
  });

  function boot() {
    if (!document.body) { setTimeout(boot, 500); return; }
    buildPanel();
    log('脚本已加载。点“开始”后才会动作。');
    schedule(1500);
  }

  // React 应用挂载较晚，等 body 就绪
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
