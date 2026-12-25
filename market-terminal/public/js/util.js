// DOM and formatting helpers. h() only ever sets text, never HTML, so server
// strings (headlines, names) can't inject markup.
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'style') el.style.cssText = v;
    else el.setAttribute(k, v);
  }
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

export function fmtNum(v, dp = 2) {
  if (v == null || Number.isNaN(v)) return '—';
  return v.toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp });
}

export const fmtPx = (sec, v) => fmtNum(v, sec.dp);

export function fmtVol(v) {
  if (!v) return '—';
  if (v >= 1e9) return `${(v / 1e9).toFixed(2)}B`;
  if (v >= 1e6) return `${(v / 1e6).toFixed(2)}M`;
  if (v >= 1e4) return `${(v / 1e3).toFixed(1)}K`;
  return fmtNum(v, v < 100 ? 2 : 0);
}

export const dirClass = (v) => (v > 0 ? 'up' : v < 0 ? 'down' : '');
const sign = (v) => (v > 0 ? '+' : '');

// Yields move in basis points, everything else in price and percent.
export function fmtNetChg(sec, q) {
  if (sec.type === 'RATES') return `${sign(q.chg)}${(q.chg * 100).toFixed(1)}bp`;
  return `${sign(q.chg)}${fmtNum(q.chg, sec.dp)}`;
}

export const fmtPct = (v) => (v == null ? '—' : `${sign(v)}${v.toFixed(2)}%`);

export function fmtTime(t, seconds = true) {
  const d = new Date(t);
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}${seconds ? `:${p(d.getSeconds())}` : ''}`;
}

export function flash(el, up) {
  el.classList.remove('flash-up', 'flash-down');
  void el.offsetWidth; // restart the animation
  el.classList.add(up ? 'flash-up' : 'flash-down');
}
