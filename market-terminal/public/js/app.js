// Workspace shell: panels, command line with autocomplete, ticker tape, clocks.
import { store, api, connect, setDepthSymbols } from './store.js';
import { h, fmtPx, fmtPct, dirClass, flash } from './util.js';
import { VIEWS, SECURITY_FUNCS, GLOBAL_FUNCS, TIMEFRAMES } from './views.js';

const LS_KEY = 'meridian.workspace.v1';
const MAX_PANELS = 6;
const LAYOUTS = ['1', '2', '4', '6'];
const DEFAULT_PANELS = [
  { fn: 'WORLD' },
  { fn: 'CHART', sym: 'SPX', opt: '1M' },
  { fn: 'NEWS' },
  { fn: 'DESC', sym: 'AAPL' },
  { fn: 'MOVERS' },
  { fn: 'BOOK', sym: 'NVDA' },
];
const DEFAULT_WATCH = ['AAPL', 'MSFT', 'NVDA', 'SPX', 'EURUSD', 'GC1', 'BTCUSD', 'US10Y'];
const TAPE_ORDER = ['INDEX', 'FX', 'CMDTY', 'CRYPTO', 'RATES', 'EQUITY'];

const grid = document.getElementById('grid');
const input = document.getElementById('cmd');
const suggestBox = document.getElementById('suggest');
const statusMsg = document.getElementById('status-msg');

let panels = [];
let layout = '4';
let focused = 0;
let maxed = -1;
const history = [];
let historyIdx = -1;

function loadWorkspace() {
  try { return JSON.parse(localStorage.getItem(LS_KEY)) || {}; } catch { return {}; }
}

function save() {
  try {
    localStorage.setItem(LS_KEY, JSON.stringify({ layout, focused, watch: store.watch, panels: panels.map((p) => p.cfg) }));
  } catch { /* storage unavailable: workspace just won't persist */ }
}

function validCfg(cfg) {
  return cfg && VIEWS[cfg.fn] && (!SECURITY_FUNCS.includes(cfg.fn) || cfg.fn === 'NEWS' || store.secs.has(cfg.sym));
}

const visibleCount = () => Number(layout);

class Panel {
  constructor(i) {
    this.i = i;
    this.title = h('span', { class: 'ptitle' });
    this.tabs = h('span', { class: 'ptabs' });
    this.body = h('div', { class: 'pbody' });
    this.el = h('section', { class: 'panel', onmousedown: () => setFocus(i) },
      h('div', { class: 'phead', ondblclick: () => toggleMax(i) },
        h('span', { class: 'pnum' }, `${i + 1}`), this.title, this.tabs,
        h('button', { class: 'pbtn', title: 'Maximize / restore (MAX)', onclick: (e) => { e.stopPropagation(); toggleMax(i); } }, '⛶')),
      this.body);
    this.ctx = {
      openLinked: (sym, fn = 'CHART') => panels[linkedIndex(this.i)].load({ fn, sym }),
      openHere: (sym, fn = 'CHART') => this.load({ fn, sym }),
      persist: (patch) => { Object.assign(this.cfg, patch); save(); },
    };
  }

  load(cfg) {
    this.view?.destroy();
    this.cfg = { ...cfg };
    this.body.replaceChildren();
    this.body.scrollTop = 0;
    this.view = new VIEWS[cfg.fn](this.ctx, this.cfg);
    this.title.textContent = this.view.title();
    this.tabs.replaceChildren(...(cfg.sym ? SECURITY_FUNCS.map((fn) => h('button', {
      class: `ptab${fn === cfg.fn ? ' on' : ''}`,
      onclick: (e) => { e.stopPropagation(); this.load({ fn, sym: cfg.sym }); },
    }, fn)) : []));
    Promise.resolve(this.view.mount(this.body)).catch((err) => {
      this.body.replaceChildren(h('div', { class: 'empty down' }, `ERROR: ${err.message}`));
    });
    save();
    syncDepth();
  }
}

function linkedIndex(i) {
  const n = visibleCount();
  return n === 1 ? i : (i + 1) % n;
}

function syncDepth() {
  setDepthSymbols(panels.slice(0, visibleCount()).filter((p) => p.cfg?.fn === 'BOOK').map((p) => p.cfg.sym));
}

function setFocus(i) {
  focused = i;
  panels.forEach((p, j) => p.el.classList.toggle('focus', j === i));
  save();
}

function toggleMax(i = focused) {
  maxed = maxed === i ? -1 : i;
  grid.classList.toggle('maxed', maxed >= 0);
  panels.forEach((p, j) => p.el.classList.toggle('max', j === maxed));
  setFocus(i);
}

function setLayout(l) {
  if (!LAYOUTS.includes(l)) return status(`LAYOUT MUST BE ONE OF ${LAYOUTS.join(', ')}`, true);
  layout = l;
  grid.dataset.layout = l;
  panels.forEach((p, j) => p.el.classList.toggle('hidden', j >= visibleCount()));
  if (focused >= visibleCount()) setFocus(0);
  if (maxed >= visibleCount()) toggleMax(maxed);
  syncDepth();
  save();
}

let statusTimer;
function status(msg, error = false) {
  statusMsg.textContent = msg;
  statusMsg.className = error ? 'down' : '';
  clearTimeout(statusTimer);
  statusTimer = setTimeout(() => { statusMsg.textContent = ''; }, 5000);
}

// ---- commands -------------------------------------------------------------

function execute(raw) {
  const toks = raw.trim().toUpperCase().split(/\s+/).filter(Boolean);
  if (!toks.length) return;
  let target = focused;
  if (/^[1-6]$/.test(toks[0]) && toks.length > 1) {
    target = Number(toks.shift()) - 1;
    if (target >= visibleCount()) return status(`PANEL ${target + 1} IS NOT IN LAYOUT ${layout}`, true);
  }
  const panel = panels[target];
  const [a, b, c] = toks;

  if (a === 'LAYOUT') return setLayout(b);
  if (a === 'MAX') return toggleMax(target);
  if (a === 'RESET') {
    try { localStorage.removeItem(LS_KEY); } catch { /* ignore */ }
    store.watch = [...DEFAULT_WATCH];
    panels.forEach((p, j) => p.load(DEFAULT_PANELS[j]));
    setLayout('4');
    return status('WORKSPACE RESET');
  }
  if (a === 'WATCH' && b && /^[+-]/.test(b)) {
    const sym = b.slice(1);
    if (!store.secs.has(sym)) return status(`UNKNOWN SECURITY: ${sym}`, true);
    store.watch = b[0] === '+' ? [...new Set([...store.watch, sym])] : store.watch.filter((s) => s !== sym);
    save();
    store.emit('watch');
    return status(`${sym} ${b[0] === '+' ? 'ADDED TO' : 'REMOVED FROM'} WATCH LIST`);
  }
  if (store.secs.has(a)) {
    let fn, opt;
    if (SECURITY_FUNCS.includes(b)) { fn = b; opt = c; }
    else if (TIMEFRAMES.includes(b)) { fn = 'CHART'; opt = b; }
    else if (b) return status(`UNKNOWN FUNCTION: ${b}`, true);
    else fn = panel.cfg.sym && SECURITY_FUNCS.includes(panel.cfg.fn) ? panel.cfg.fn : 'CHART';
    if (fn === 'CHART' && !opt && panel.cfg.fn === 'CHART') opt = panel.cfg.opt;
    panel.load({ fn, sym: a, opt });
  } else if (SECURITY_FUNCS.includes(a) && panel.cfg.sym) {
    panel.load({ fn: a, sym: panel.cfg.sym, opt: b });
  } else if (GLOBAL_FUNCS.includes(a)) {
    panel.load({ fn: a });
  } else {
    return status(`UNKNOWN SECURITY OR FUNCTION: ${a}  (F1 OR HELP FOR COMMANDS)`, true);
  }
  setFocus(target);
}

// ---- autocomplete -----------------------------------------------------------

let suggestions = [];
let selIdx = -1;

function currentToken() {
  const m = input.value.toUpperCase().match(/^(\s*(?:[1-6]\s+)?)(\S*)$/);
  return m ? { prefix: m[1], token: m[2] } : null;
}

function updateSuggestions() {
  const cur = currentToken();
  suggestions = [];
  if (cur && cur.token) {
    const t = cur.token;
    const secs = store.list
      .filter((s) => s.sym.startsWith(t) || (t.length >= 2 && s.name.includes(t)))
      .sort((x, y) => (y.sym.startsWith(t) - x.sym.startsWith(t)) || x.sym.localeCompare(y.sym))
      .map((s) => ({ value: s.sym, label: s.name, kind: s.type }));
    const fns = [...GLOBAL_FUNCS, ...SECURITY_FUNCS, 'LAYOUT', 'MAX', 'RESET']
      .filter((f, i, all) => f.startsWith(t) && all.indexOf(f) === i)
      .map((f) => ({ value: f, label: 'FUNCTION', kind: 'CMD' }));
    suggestions = [...fns, ...secs].slice(0, 9);
  }
  selIdx = -1;
  renderSuggestions();
}

function renderSuggestions() {
  suggestBox.replaceChildren(...suggestions.map((s, i) => h('div', {
    class: `opt${i === selIdx ? ' sel' : ''}`,
    onmousedown: (e) => { e.preventDefault(); accept(i); },
  }, h('b', {}, s.value), h('span', {}, s.label), h('span', { class: 'muted' }, s.kind))));
  suggestBox.style.display = suggestions.length ? 'block' : 'none';
}

function accept(i) {
  const cur = currentToken();
  if (!cur || !suggestions[i]) return;
  input.value = `${cur.prefix}${suggestions[i].value} `;
  suggestions = [];
  renderSuggestions();
}

function closeSuggestions() {
  suggestions = [];
  renderSuggestions();
}

input.addEventListener('input', updateSuggestions);
input.addEventListener('blur', closeSuggestions);
input.addEventListener('keydown', (e) => {
  const open = suggestions.length > 0;
  if (e.key === 'Tab') {
    e.preventDefault();
    if (open) accept(Math.max(0, selIdx));
  } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    const d = e.key === 'ArrowDown' ? 1 : -1;
    if (open) {
      selIdx = (selIdx + d + suggestions.length) % suggestions.length;
      renderSuggestions();
    } else if (history.length) {
      historyIdx = Math.max(-1, Math.min(history.length - 1, historyIdx - d));
      input.value = historyIdx >= 0 ? history[historyIdx] : '';
    }
  } else if (e.key === 'Enter') {
    e.preventDefault();
    if (open && selIdx >= 0) accept(selIdx);
    const cmd = input.value.trim();
    if (cmd) {
      history.unshift(cmd);
      history.length = Math.min(history.length, 50);
    }
    historyIdx = -1;
    input.value = '';
    closeSuggestions();
    execute(cmd);
  } else if (e.key === 'Escape') {
    if (open) closeSuggestions();
    else input.value = '';
  }
});

document.addEventListener('keydown', (e) => {
  if (e.altKey && /^[1-6]$/.test(e.key)) {
    e.preventDefault();
    const i = Number(e.key) - 1;
    if (i < visibleCount()) setFocus(i);
    return;
  }
  if (e.key === 'F1') {
    e.preventDefault();
    panels[focused].load({ fn: 'HELP' });
    return;
  }
  if (e.key === 'Escape' && maxed >= 0 && document.activeElement !== input) {
    toggleMax(maxed);
    return;
  }
  // type-to-command: any printable key outside the command line lands in it
  if (document.activeElement !== input && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) input.focus();
});

// ---- tape & clocks ------------------------------------------------------------

function buildTape() {
  const track = document.querySelector('#tape .track');
  const secs = [...store.list].sort((a, b) => TAPE_ORDER.indexOf(a.type) - TAPE_ORDER.indexOf(b.type));
  const cells = new Map();
  const copy = () => secs.map((s) => {
    const px = h('span', { class: 'tpx' });
    const pct = h('span');
    const el = h('span', {
      class: 'titem', onclick: () => panels[focused].load({ fn: 'CHART', sym: s.sym }),
    }, h('b', {}, s.sym), px, pct);
    if (!cells.has(s.sym)) cells.set(s.sym, []);
    cells.get(s.sym).push({ px, pct, sec: s });
    return el;
  });
  track.replaceChildren(...copy(), ...copy()); // two copies so the scroll loops seamlessly
  track.style.animationDuration = `${secs.length * 3.5}s`;
  const update = (q) => {
    for (const c of cells.get(q.s) || []) {
      const prev = c.last;
      c.px.textContent = fmtPx(c.sec, q.last);
      c.pct.textContent = fmtPct(q.chgPct);
      c.pct.className = dirClass(q.chg);
      if (prev != null && prev !== q.last) flash(c.px, q.last > prev);
      c.last = q.last;
    }
  };
  store.quotes.forEach(update);
  store.on('quote', update);
}

function startClocks() {
  const zones = [['NY', 'America/New_York'], ['LDN', 'Europe/London'], ['FRA', 'Europe/Berlin'], ['TKY', 'Asia/Tokyo'], ['HK', 'Asia/Hong_Kong']];
  const box = document.getElementById('clocks');
  const els = zones.map(([label, tz]) => {
    const t = h('b');
    box.append(h('span', {}, `${label} `, t));
    return [t, new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })];
  });
  const tick = () => { const now = new Date(); els.forEach(([el, f]) => { el.textContent = f.format(now); }); };
  tick();
  setInterval(tick, 1000);
}

function watchConnection() {
  const el = document.getElementById('conn');
  const render = (s) => {
    el.className = `conn ${s}`;
    el.textContent = s === 'live' ? '● LIVE' : s === 'reconnecting' ? '● RECONNECTING' : '● CONNECTING';
  };
  render(store.status);
  store.on('status', render);
}

// ---- boot ---------------------------------------------------------------------

async function boot() {
  let secs, quotes, news;
  try {
    [secs, quotes, news] = await Promise.all([api('/api/securities'), api('/api/quotes'), api('/api/news?limit=300')]);
  } catch {
    status('SERVER UNREACHABLE — RETRYING…', true);
    setTimeout(boot, 2000);
    return;
  }
  store.list = secs;
  secs.forEach((s) => store.secs.set(s.sym, s));
  quotes.forEach((q) => store.quotes.set(q.s, q));
  store.news = news;

  const ws = loadWorkspace();
  store.watch = Array.isArray(ws.watch) ? ws.watch : [...DEFAULT_WATCH];
  layout = LAYOUTS.includes(ws.layout) ? ws.layout : '4';

  watchConnection();
  startClocks();
  buildTape();

  panels = Array.from({ length: MAX_PANELS }, (_, i) => new Panel(i));
  grid.replaceChildren(...panels.map((p) => p.el));
  panels.forEach((p, i) => p.load(validCfg(ws.panels?.[i]) ? ws.panels[i] : DEFAULT_PANELS[i]));
  setLayout(layout);
  setFocus(Number.isInteger(ws.focused) && ws.focused < visibleCount() ? ws.focused : 0);

  connect();
  input.focus();
  status('READY — TYPE A TICKER (E.G. AAPL) OR HELP');
}

boot();
