// Canvas candlestick chart with volume, SMA(20), live last bar, crosshair,
// wheel zoom and drag pan. No charting library.
import { fmtNum, fmtVol } from './util.js';

export const PERIOD = { '1M': 60_000, '5M': 300_000, '1D': 86_400_000 };
const SMA_LEN = 20;
const AXIS_W = 72;
const AXIS_H = 18;
const TOP = 18;
const MAX_BARS = 3000;
const C = {
  bg: '#000', grid: '#161616', axis: '#9a9a9a', text: '#ffa028', up: '#2fd67a', down: '#ff4d4d',
  sma: '#5ab4ff', cross: '#6a6a6a', label: '#000',
};
const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

function niceStep(range, count) {
  const raw = range / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const n = raw / mag;
  return (n < 1.5 ? 1 : n < 3 ? 2 : n < 7 ? 5 : 10) * mag;
}

export class Chart {
  constructor(wrap, sec) {
    this.sec = sec;
    this.bars = [];
    this.sma = [];
    this.tf = '1M';
    this.barW = 8;
    this.offset = 0; // bars scrolled back from the right edge
    this.mouse = null;
    this.drag = null;
    this.lastVol = null;

    this.canvas = document.createElement('canvas');
    this.ctx = this.canvas.getContext('2d');
    wrap.append(this.canvas);
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(wrap);
    this.wrap = wrap;

    const c = this.canvas;
    c.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.barW = Math.min(40, Math.max(2, this.barW * (e.deltaY < 0 ? 1.15 : 1 / 1.15)));
      this.requestDraw();
    }, { passive: false });
    c.addEventListener('mousedown', (e) => { this.drag = { x: e.offsetX, offset: this.offset }; });
    window.addEventListener('mouseup', this.onUp = () => { this.drag = null; });
    c.addEventListener('mousemove', (e) => {
      this.mouse = { x: e.offsetX, y: e.offsetY };
      if (this.drag) {
        const shift = Math.round((e.offsetX - this.drag.x) / this.barW);
        this.offset = Math.max(0, Math.min(this.bars.length - 5, this.drag.offset + shift));
      }
      this.requestDraw();
    });
    c.addEventListener('mouseleave', () => { this.mouse = null; this.requestDraw(); });
    c.addEventListener('dblclick', () => { this.offset = 0; this.barW = 8; this.requestDraw(); });
  }

  setData(bars, tf) {
    this.bars = bars.map((b) => ({ ...b }));
    this.tf = tf;
    this.offset = 0;
    this.lastVol = null;
    this.computeSma();
    this.requestDraw();
  }

  computeSma(from = 0) {
    const b = this.bars;
    for (let i = from; i < b.length; i++) {
      if (i < SMA_LEN - 1) { this.sma[i] = null; continue; }
      let sum = 0;
      for (let j = i - SMA_LEN + 1; j <= i; j++) sum += b[j].c;
      this.sma[i] = sum / SMA_LEN;
    }
    this.sma.length = b.length;
  }

  onQuote(q) {
    if (!this.bars.length) return;
    const dv = this.lastVol == null ? 0 : Math.max(0, q.vol - this.lastVol);
    this.lastVol = q.vol;
    const last = this.bars.at(-1);
    const per = PERIOD[this.tf];
    const t = this.tf === '1D' ? last.t : Math.floor(q.time / per) * per;
    if (t > last.t) {
      this.bars.push({ t, o: q.last, h: q.last, l: q.last, c: q.last, v: dv });
      if (this.bars.length > MAX_BARS) { this.bars.shift(); this.sma.shift(); }
      else if (this.offset) this.offset++; // keep the user's scrolled view still
    } else {
      last.h = Math.max(last.h, q.last);
      last.l = Math.min(last.l, q.last);
      last.c = q.last;
      last.v += dv;
    }
    this.computeSma(this.bars.length - 1);
    this.requestDraw();
  }

  resize() {
    const r = this.wrap.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    this.w = Math.max(50, r.width);
    this.h = Math.max(50, r.height);
    this.canvas.width = Math.round(this.w * dpr);
    this.canvas.height = Math.round(this.h * dpr);
    this.dpr = dpr;
    this.draw();
  }

  requestDraw() {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => { this.raf = 0; this.draw(); });
  }

  fmtTime(t, detailed) {
    const d = new Date(t);
    const p = (n) => String(n).padStart(2, '0');
    if (this.tf === '1D') {
      return detailed ? `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}` : `${MONTHS[d.getMonth()]} ${p(d.getDate())}`;
    }
    return `${p(d.getHours())}:${p(d.getMinutes())}`;
  }

  draw() {
    const { ctx, w, h, sec } = this;
    if (!w) return;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = C.bg;
    ctx.fillRect(0, 0, w, h);
    ctx.font = '11px Consolas, Menlo, monospace';
    ctx.textBaseline = 'middle';
    if (!this.bars.length) {
      ctx.fillStyle = C.axis;
      ctx.fillText('LOADING…', 10, h / 2);
      return;
    }

    const plotW = w - AXIS_W;
    const plotH = h - AXIS_H - TOP;
    const volH = Math.round(plotH * 0.18);
    const priceH = plotH - volH - 6;
    const bw = this.barW;
    const n = Math.max(1, Math.floor((plotW - 6) / bw));
    const end = this.bars.length - this.offset;
    const start = Math.max(0, end - n);
    const vis = this.bars.slice(start, end);
    const sma = this.sma.slice(start, end);

    let hi = -Infinity, lo = Infinity, maxV = 0;
    vis.forEach((b, i) => {
      hi = Math.max(hi, b.h, sma[i] ?? -Infinity);
      lo = Math.min(lo, b.l, sma[i] ?? Infinity);
      maxV = Math.max(maxV, b.v);
    });
    if (hi === lo) { hi += 1; lo -= 1; }
    const pad = (hi - lo) * 0.06;
    hi += pad; lo -= pad;

    const y = (p) => TOP + ((hi - p) / (hi - lo)) * priceH;
    const x = (i) => plotW - 6 - (vis.length - i - 0.5) * bw;
    const volTop = TOP + priceH + 6;

    // price grid
    const step = niceStep(hi - lo, Math.max(2, Math.floor(priceH / 45)));
    ctx.fillStyle = C.axis;
    ctx.textAlign = 'left';
    for (let p = Math.ceil(lo / step) * step; p <= hi; p += step) {
      const yy = Math.round(y(p)) + 0.5;
      ctx.strokeStyle = C.grid;
      ctx.beginPath(); ctx.moveTo(0, yy); ctx.lineTo(plotW, yy); ctx.stroke();
      ctx.fillText(fmtNum(p, sec.dp), plotW + 6, yy);
    }

    // time grid
    const every = Math.max(1, Math.ceil(90 / bw));
    ctx.textAlign = 'center';
    for (let i = vis.length - 1; i >= 0; i -= every) {
      const xx = Math.round(x(i)) + 0.5;
      ctx.strokeStyle = C.grid;
      ctx.beginPath(); ctx.moveTo(xx, TOP); ctx.lineTo(xx, volTop + volH); ctx.stroke();
      ctx.fillText(this.fmtTime(vis[i].t), xx, h - AXIS_H / 2);
    }

    // volume
    if (maxV > 0) {
      vis.forEach((b, i) => {
        const vh = (b.v / maxV) * volH;
        ctx.fillStyle = b.c >= b.o ? 'rgba(47,214,122,.35)' : 'rgba(255,77,77,.35)';
        ctx.fillRect(x(i) - Math.max(1, bw * 0.35), volTop + volH - vh, Math.max(1, bw * 0.7), vh);
      });
    }

    // candles
    const bodyW = Math.max(1, Math.floor(bw * 0.7));
    vis.forEach((b, i) => {
      const xx = Math.round(x(i));
      const col = b.c >= b.o ? C.up : C.down;
      ctx.strokeStyle = col;
      ctx.fillStyle = col;
      ctx.beginPath(); ctx.moveTo(xx + 0.5, y(b.h)); ctx.lineTo(xx + 0.5, y(b.l)); ctx.stroke();
      const top = y(Math.max(b.o, b.c));
      ctx.fillRect(xx - Math.floor(bodyW / 2), top, bodyW, Math.max(1, y(Math.min(b.o, b.c)) - top));
    });

    // SMA
    ctx.strokeStyle = C.sma;
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    let started = false;
    sma.forEach((v, i) => {
      if (v == null) return;
      if (!started) { ctx.moveTo(x(i), y(v)); started = true; } else ctx.lineTo(x(i), y(v));
    });
    ctx.stroke();
    ctx.lineWidth = 1;

    // last price line + axis label
    const last = this.bars.at(-1);
    const ly = Math.round(y(last.c)) + 0.5;
    const lastCol = last.c >= last.o ? C.up : C.down;
    ctx.strokeStyle = lastCol;
    ctx.setLineDash([3, 3]);
    ctx.beginPath(); ctx.moveTo(0, ly); ctx.lineTo(plotW, ly); ctx.stroke();
    ctx.setLineDash([]);
    this.axisLabel(fmtNum(last.c, sec.dp), plotW, ly, lastCol);

    // crosshair
    let hover = vis.at(-1);
    const m = this.mouse;
    if (m && m.x < plotW && m.y > TOP && m.y < volTop + volH) {
      const i = Math.max(0, Math.min(vis.length - 1, Math.round(vis.length - 0.5 - (plotW - 6 - m.x) / bw)));
      hover = vis[i];
      const xx = Math.round(x(i)) + 0.5;
      ctx.strokeStyle = C.cross;
      ctx.setLineDash([2, 3]);
      ctx.beginPath();
      ctx.moveTo(xx, TOP); ctx.lineTo(xx, volTop + volH);
      ctx.moveTo(0, m.y + 0.5); ctx.lineTo(plotW, m.y + 0.5);
      ctx.stroke();
      ctx.setLineDash([]);
      if (m.y < TOP + priceH) this.axisLabel(fmtNum(hi - ((m.y - TOP) / priceH) * (hi - lo), sec.dp), plotW, m.y, '#ccc');
      const label = this.fmtTime(hover.t, true);
      const tw = ctx.measureText(label).width + 10;
      ctx.fillStyle = '#ccc';
      ctx.fillRect(xx - tw / 2, h - AXIS_H, tw, AXIS_H);
      ctx.fillStyle = C.label;
      ctx.textAlign = 'center';
      ctx.fillText(label, xx, h - AXIS_H / 2);
    }

    // OHLC readout
    ctx.textAlign = 'left';
    ctx.fillStyle = C.text;
    const hc = hover.c >= hover.o ? C.up : C.down;
    const parts = [
      [`${this.fmtTime(hover.t, true)}  `, C.text],
      ['O ', C.axis], [`${fmtNum(hover.o, sec.dp)}  `, hc],
      ['H ', C.axis], [`${fmtNum(hover.h, sec.dp)}  `, hc],
      ['L ', C.axis], [`${fmtNum(hover.l, sec.dp)}  `, hc],
      ['C ', C.axis], [`${fmtNum(hover.c, sec.dp)}  `, hc],
      ...(hover.v ? [['V ', C.axis], [`${fmtVol(hover.v)}  `, C.text]] : []),
      ['SMA20', C.sma],
    ];
    let px = 6;
    for (const [txt, col] of parts) {
      ctx.fillStyle = col;
      ctx.fillText(txt, px, TOP / 2 + 1);
      px += ctx.measureText(txt).width;
    }
  }

  axisLabel(text, plotW, yy, bg) {
    const { ctx } = this;
    ctx.fillStyle = bg;
    ctx.fillRect(plotW + 1, yy - 8, AXIS_W - 2, 16);
    ctx.fillStyle = C.label;
    ctx.textAlign = 'left';
    ctx.fillText(text, plotW + 6, yy);
  }

  destroy() {
    this.ro.disconnect();
    window.removeEventListener('mouseup', this.onUp);
    cancelAnimationFrame(this.raf);
  }
}
