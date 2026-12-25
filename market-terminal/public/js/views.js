// Panel functions. Each view mounts into a panel body, listens to store events,
// and cleans up in destroy(). ctx gives it openLinked/openHere/persist.
import { store, api } from './store.js';
import { Chart } from './chart.js';
import { h, fmtNum, fmtPx, fmtVol, fmtNetChg, fmtPct, fmtTime, dirClass, flash } from './util.js';

export const TIMEFRAMES = ['1M', '5M', '1D'];
export const SECURITY_FUNCS = ['CHART', 'DESC', 'BOOK', 'NEWS'];

class View {
  constructor(ctx, cfg) {
    this.ctx = ctx;
    this.cfg = cfg;
    this.sym = cfg.sym;
    this.sec = cfg.sym ? store.secs.get(cfg.sym) : null;
    this.unsubs = [];
  }
  on(evt, fn) { this.unsubs.push(store.on(evt, fn)); }
  every(ms, fn) { const id = setInterval(fn, ms); this.unsubs.push(() => clearInterval(id)); }
  title() { return this.sec ? `${this.sym} ${this.sec.type} · ${this.sec.name}` : ''; }
  destroy() { this.unsubs.forEach((u) => u()); this.unsubs = []; }
}

function symLink(ctx, sym, fn = 'CHART') {
  return h('span', {
    class: 'sym-link',
    title: 'Click: open in next panel · Shift+click: open here',
    onclick: (e) => { e.stopPropagation(); (e.shiftKey ? ctx.openHere : ctx.openLinked)(sym, fn); },
  }, sym);
}

// One-line live quote shown at the top of every security function.
function quoteStrip(sec) {
  const last = h('span', { class: 'qlast' });
  const chg = h('span');
  const pct = h('span');
  const ba = h('span', { class: 'muted' });
  const vol = h('span', { class: 'muted' });
  const time = h('span', { class: 'muted right' });
  const el = h('div', { class: 'strip' }, h('span', { class: 'qsym' }, sec.sym), last, chg, pct, ba, vol, time);
  let prev = null;
  const update = (q) => {
    last.textContent = fmtPx(sec, q.last);
    if (prev != null && q.last !== prev) flash(last, q.last > prev);
    prev = q.last;
    chg.textContent = fmtNetChg(sec, q);
    pct.textContent = fmtPct(q.chgPct);
    chg.className = pct.className = dirClass(q.chg);
    ba.textContent = `${fmtPx(sec, q.bid)} / ${fmtPx(sec, q.ask)}`;
    vol.textContent = q.vol ? `VOL ${fmtVol(q.vol)}` : '';
    time.textContent = fmtTime(q.time);
  };
  const q = store.quotes.get(sec.sym);
  if (q) update(q);
  return { el, update };
}

export class ChartView extends View {
  mount(body) {
    this.tf = TIMEFRAMES.includes(this.cfg.opt) ? this.cfg.opt : '1M';
    this.strip = quoteStrip(this.sec);
    this.buttons = TIMEFRAMES.map((tf) => h('button', { class: 'tbtn', onclick: () => this.setTf(tf) }, tf));
    const toolbar = h('div', { class: 'toolbar' }, this.buttons, h('span', { class: 'hint' }, 'WHEEL ZOOM · DRAG PAN · DBL-CLICK RESET'));
    const wrap = h('div', { class: 'chart-wrap' });
    body.append(this.strip.el, toolbar, wrap);
    this.chart = new Chart(wrap, this.sec);
    this.on('quote', (q) => {
      if (q.s !== this.sym) return;
      this.strip.update(q);
      if (this.loaded) this.chart.onQuote(q);
    });
    this.setTf(this.tf);
  }

  async setTf(tf) {
    this.tf = tf;
    this.loaded = false;
    this.buttons.forEach((b) => b.classList.toggle('on', b.textContent === tf));
    this.ctx.persist({ opt: tf });
    const { bars } = await api(`/api/history/${this.sym}?tf=${tf}&limit=1500`);
    if (this.tf !== tf || !this.chart) return;
    this.chart.setData(bars, tf);
    this.loaded = true;
  }

  title() { return `${super.title()} — CHART`; }
  destroy() { super.destroy(); this.chart.destroy(); this.chart = null; }
}

export class DescView extends View {
  async mount(body) {
    const sec = this.sec;
    this.strip = quoteStrip(sec);
    const live = {};
    const liveRows = [['OPEN', 'open'], ['HIGH', 'high'], ['LOW', 'low'], ['PREV CLOSE', 'prev'], ['BID', 'bid'], ['ASK', 'ask'], ['SPREAD', 'spread'], ['VOLUME', 'vol']];
    const liveGrid = h('div', { class: 'kv' }, liveRows.map(([label, key]) => [h('span', { class: 'k' }, label), live[key] = h('span', { class: 'v' }, '—')]));
    const statGrid = h('div', { class: 'kv' }, h('span', { class: 'k' }, 'LOADING…'));
    this.newsList = h('div', { class: 'news compact' });
    body.append(
      this.strip.el,
      h('div', { class: 'desc' },
        h('div', { class: 'card' }, h('div', { class: 'card-h' }, 'PROFILE & STATISTICS'), statGrid),
        h('div', { class: 'card' }, h('div', { class: 'card-h' }, 'SESSION'), liveGrid)),
      h('div', { class: 'card-h pad' }, 'RELATED HEADLINES'),
      this.newsList,
    );

    const updateLive = (q) => {
      for (const k of ['open', 'high', 'low', 'prev', 'bid', 'ask']) live[k].textContent = fmtPx(sec, q[k]);
      live.spread.textContent = fmtPx(sec, q.ask - q.bid);
      live.vol.textContent = fmtVol(q.vol);
    };
    const q0 = store.quotes.get(this.sym);
    if (q0) updateLive(q0);
    this.on('quote', (q) => { if (q.s === this.sym) { this.strip.update(q); updateLive(q); } });

    const renderNews = () => {
      const items = store.news.filter((n) => n.syms.includes(this.sym)).slice(0, 15);
      this.newsList.replaceChildren(...(items.length ? items.map((n) => newsRow(this.ctx, n)) : [h('div', { class: 'empty' }, 'NO HEADLINES YET')]));
    };
    renderNews();
    this.on('news', (n) => { if (n.syms.includes(this.sym)) renderNews(); });

    const p = await api(`/api/profile/${this.sym}`);
    const pct = (v) => h('span', { class: `v ${dirClass(v)}` }, fmtPct(v));
    const rows = [
      ['NAME', p.name], ['TYPE', p.type], ['EXCHANGE', p.exch], ['CURRENCY', p.ccy], ['SECTOR', p.sector],
      ['52W HIGH', fmtPx(sec, p.hi52)], ['52W LOW', fmtPx(sec, p.lo52)],
      ['1M RETURN', pct(p.ret1m)], ['3M RETURN', pct(p.ret3m)], ['1Y RETURN', pct(p.ret1y)],
      ['30D REALIZED VOL', `${fmtNum(p.rv30, 1)}%`],
      ['AVG DAILY VOL (30D)', p.avgVol30 ? fmtVol(p.avgVol30) : '—'],
      ['BETA VS SPX (1Y)', p.beta == null ? '—' : fmtNum(p.beta, 2)],
    ];
    statGrid.replaceChildren(...rows.flatMap(([k, v]) => [h('span', { class: 'k' }, k), v instanceof Node ? v : h('span', { class: 'v' }, v)]));
  }
  title() { return `${super.title()} — DESCRIPTION`; }
}

export class BookView extends View {
  mount(body) {
    this.strip = quoteStrip(this.sec);
    this.table = h('div', { class: 'book' });
    this.foot = h('div', { class: 'book-foot' });
    body.append(this.strip.el, this.table, this.foot);
    this.on('quote', (q) => { if (q.s === this.sym) this.strip.update(q); });
    this.on('depth', (d) => { if (d.s === this.sym) this.render(d); });
    api(`/api/depth/${this.sym}`).then((d) => (d ? this.render(d) : this.table.replaceChildren(h('div', { class: 'empty' }, 'NO ORDER BOOK — INDICES ARE CALCULATED, NOT TRADED'))));
  }

  render(d) {
    const sec = this.sec;
    const cum = (side) => side.reduce((acc, l) => [...acc, (acc.at(-1) || 0) + l.sz], []);
    const cb = cum(d.bids), ca = cum(d.asks);
    const max = Math.max(cb.at(-1), ca.at(-1));
    const header = h('div', { class: 'brow bhead' }, h('span', {}, 'CUM'), h('span', {}, 'SIZE'), h('span', {}, 'BID'), h('span', {}, 'ASK'), h('span', {}, 'SIZE'), h('span', {}, 'CUM'));
    const rows = d.bids.map((b, i) => {
      const a = d.asks[i];
      return h('div', { class: 'brow' },
        h('span', { class: 'muted' }, fmtVol(cb[i])),
        h('span', { class: 'bbar', style: `--w:${(cb[i] / max) * 100}%` }, fmtVol(b.sz)),
        h('span', { class: 'up' }, fmtPx(sec, b.px)),
        h('span', { class: 'down' }, fmtPx(sec, a.px)),
        h('span', { class: 'abar', style: `--w:${(ca[i] / max) * 100}%` }, fmtVol(a.sz)),
        h('span', { class: 'muted' }, fmtVol(ca[i])));
    });
    this.table.replaceChildren(header, ...rows);
    const bt = cb.at(-1), at = ca.at(-1);
    const imb = ((bt - at) / (bt + at)) * 100;
    const spread = d.asks[0].px - d.bids[0].px;
    this.foot.replaceChildren(
      h('span', {}, `SPREAD ${fmtPx(sec, spread)}`),
      h('span', {}, `MID ${fmtNum((d.asks[0].px + d.bids[0].px) / 2, sec.dp + 1)}`),
      h('span', {}, `BID DEPTH ${fmtVol(bt)}`),
      h('span', {}, `ASK DEPTH ${fmtVol(at)}`),
      h('span', { class: dirClass(imb) }, `IMBALANCE ${fmtPct(imb)}`));
  }
  title() { return `${super.title()} — ORDER BOOK`; }
}

function newsRow(ctx, n, fresh = false) {
  return h('div', { class: `item${fresh ? ' new' : ''}` },
    h('span', { class: 'muted' }, fmtTime(n.time)),
    n.hot ? h('span', { class: 'tag' }, 'HOT') : h('span'),
    h('span', { class: 'hl' }, n.headline, ' ', n.syms.map((s) => [symLink(ctx, s), ' '])));
}

export class NewsView extends View {
  mount(body) {
    this.list = h('div', { class: 'news' });
    body.append(h('div', { class: 'news-head' }, `SOURCE: SIM WIRE${this.sym ? ` · FILTER: ${this.sym}` : ' · ALL SECURITIES'}`), this.list);
    const match = (n) => !this.sym || n.syms.includes(this.sym);
    const items = store.news.filter(match).slice(0, 200);
    this.list.replaceChildren(...(items.length ? items.map((n) => newsRow(this.ctx, n)) : [h('div', { class: 'empty' }, 'WAITING FOR HEADLINES…')]));
    this.on('news', (n) => {
      if (!match(n)) return;
      this.list.querySelector('.empty')?.remove();
      this.list.prepend(newsRow(this.ctx, n, true));
      while (this.list.children.length > 200) this.list.lastChild.remove();
    });
  }
  title() { return this.sym ? `${super.title()} — NEWS` : 'TOP NEWS — ALL SECURITIES'; }
}

const MONITORS = {
  WORLD: { type: 'INDEX', title: 'WORLD EQUITY INDICES' },
  EQUITY: { type: 'EQUITY', title: 'US EQUITY MONITOR' },
  FX: { type: 'FX', title: 'FX MONITOR — G10 MAJORS' },
  CMDTY: { type: 'CMDTY', title: 'COMMODITIES — FRONT MONTH FUTURES' },
  CRYPTO: { type: 'CRYPTO', title: 'DIGITAL ASSETS' },
  RATES: { type: 'RATES', title: 'GOVERNMENT BOND YIELDS' },
  WATCH: { type: null, title: 'WATCH LIST' },
};

export class MonitorView extends View {
  mount(body) {
    this.body = body;
    this.render();
    this.on('quote', (q) => this.update(q));
    if (this.cfg.fn === 'WATCH') this.on('watch', () => this.render());
  }

  symbols() {
    const m = MONITORS[this.cfg.fn];
    return m.type ? store.list.filter((s) => s.type === m.type).map((s) => s.sym) : store.watch.filter((s) => store.secs.has(s));
  }

  render() {
    this.rows = new Map();
    const syms = this.symbols();
    if (!syms.length) {
      this.body.replaceChildren(h('div', { class: 'empty' }, 'WATCH LIST IS EMPTY — TYPE  WATCH +AAPL  TO ADD'));
      return;
    }
    const cols = ['TICKER', 'NAME', 'LAST', 'NET CHG', '%CHG', 'BID', 'ASK', 'DAY RANGE', 'VOLUME', 'TIME'];
    const cls = ['l', 'l c-name', '', '', '', 'c-ba', 'c-ba', 'c-range', 'c-vol', 'c-time'];
    const tbody = h('tbody');
    for (const sym of syms) {
      const sec = store.secs.get(sym);
      const cells = {
        last: h('td'), chg: h('td'), pct: h('td'), bid: h('td', { class: 'c-ba' }), ask: h('td', { class: 'c-ba' }),
        mark: h('i'), vol: h('td', { class: 'c-vol' }), time: h('td', { class: 'c-time muted' }), prev: null,
      };
      const tr = h('tr', {
        class: 'row',
        title: 'Click: chart in next panel · Shift+click: chart here',
        onclick: (e) => (e.shiftKey ? this.ctx.openHere : this.ctx.openLinked)(sym, 'CHART'),
      },
      h('td', { class: 'l tick' }, sym), h('td', { class: 'l c-name muted' }, sec.name),
      cells.last, cells.chg, cells.pct, cells.bid, cells.ask,
      h('td', { class: 'c-range' }, h('span', { class: 'range' }, cells.mark)), cells.vol, cells.time);
      tbody.append(tr);
      this.rows.set(sym, { sec, ...cells });
      const q = store.quotes.get(sym);
      if (q) this.update(q);
    }
    this.body.replaceChildren(h('table', { class: 'mon' },
      h('thead', {}, h('tr', {}, cols.map((c, i) => h('th', { class: cls[i] }, c)))), tbody));
  }

  update(q) {
    const r = this.rows?.get(q.s);
    if (!r) return;
    r.last.textContent = fmtPx(r.sec, q.last);
    if (r.prev != null && r.prev !== q.last) flash(r.last, q.last > r.prev);
    r.prev = q.last;
    r.chg.textContent = fmtNetChg(r.sec, q);
    r.pct.textContent = fmtPct(q.chgPct);
    r.chg.className = r.pct.className = dirClass(q.chg);
    r.bid.textContent = fmtPx(r.sec, q.bid);
    r.ask.textContent = fmtPx(r.sec, q.ask);
    const span = q.high - q.low;
    r.mark.style.left = `${span > 0 ? ((q.last - q.low) / span) * 100 : 50}%`;
    r.mark.parentElement.title = `${fmtPx(r.sec, q.low)} – ${fmtPx(r.sec, q.high)}`;
    r.vol.textContent = fmtVol(q.vol);
    r.time.textContent = fmtTime(q.time);
  }

  title() { return MONITORS[this.cfg.fn].title; }
}

export class MoversView extends View {
  mount(body) {
    this.boxes = { up: h('div'), down: h('div'), active: h('div') };
    body.append(h('div', { class: 'movers' },
      h('div', { class: 'card' }, h('div', { class: 'card-h' }, 'TOP GAINERS'), this.boxes.up),
      h('div', { class: 'card' }, h('div', { class: 'card-h' }, 'TOP LOSERS'), this.boxes.down),
      h('div', { class: 'card' }, h('div', { class: 'card-h' }, 'MOST ACTIVE ($ TURNOVER)'), this.boxes.active)));
    this.render();
    this.every(1000, () => this.render());
  }

  render() {
    const eq = store.list.filter((s) => s.type === 'EQUITY').map((s) => [s, store.quotes.get(s.sym)]).filter(([, q]) => q);
    const table = (rows) => h('table', { class: 'mon' }, h('tbody', {}, rows.map(([s, q]) => h('tr', {
      class: 'row', onclick: (e) => (e.shiftKey ? this.ctx.openHere : this.ctx.openLinked)(s.sym, 'CHART'),
    },
    h('td', { class: 'l tick' }, s.sym), h('td', {}, fmtPx(s, q.last)),
    h('td', { class: dirClass(q.chg) }, fmtPct(q.chgPct)), h('td', { class: 'muted' }, fmtVol(q.vol * q.last))))));
    const byPct = [...eq].sort((a, b) => b[1].chgPct - a[1].chgPct);
    this.boxes.up.replaceChildren(table(byPct.slice(0, 6)));
    this.boxes.down.replaceChildren(table(byPct.slice(-6).reverse()));
    this.boxes.active.replaceChildren(table([...eq].sort((a, b) => b[1].vol * b[1].last - a[1].vol * a[1].last).slice(0, 6)));
  }

  title() { return 'MARKET MOVERS — US EQUITIES'; }
}

export class HelpView extends View {
  mount(body) {
    const sec = [
      ['SECURITY FUNCTIONS', [
        ['AAPL', 'Load a security (keeps the panel\'s current function, else CHART)'],
        ['AAPL CHART 5M', 'Candlestick chart — timeframes 1M, 5M, 1D'],
        ['AAPL DESC', 'Profile, 52-week range, returns, realized vol, beta'],
        ['AAPL BOOK', 'Level 2 order book, 10 levels, live'],
        ['AAPL NEWS', 'Headlines for one security'],
        ['BOOK', 'Switch function for the security already in the panel'],
      ]],
      ['MARKET MONITORS', [
        ['WORLD', 'World equity indices'], ['EQUITY', 'US equities'], ['FX', 'G10 currency pairs'],
        ['CMDTY', 'Commodity futures'], ['CRYPTO', 'Digital assets'], ['RATES', 'Government bond yields'],
        ['MOVERS', 'Gainers, losers, most active'], ['NEWS', 'Top news, all securities'],
        ['WATCH', 'Your watch list  ·  WATCH +TSLA  ·  WATCH -TSLA'],
      ]],
      ['WORKSPACE', [
        ['3 NVDA BOOK', 'Leading number sends the command to that panel'],
        ['LAYOUT 1 | 2 | 4 | 6', 'Number of panels'],
        ['MAX', 'Maximize / restore the focused panel (or double-click its header)'],
        ['RESET', 'Restore the default workspace'],
        ['ALT+1 … ALT+6', 'Focus a panel'],
        ['TAB · ↑ ↓ · ESC', 'Accept suggestion · browse history/suggestions · clear'],
        ['CLICK / SHIFT+CLICK', 'On a ticker: open in next panel / in this panel'],
      ]],
    ];
    body.append(h('div', { class: 'help' },
      h('p', { class: 'muted' }, 'Type anywhere to reach the command line. All market data is simulated by the local server.'),
      sec.map(([title, rows]) => [h('div', { class: 'card-h' }, title),
        h('div', { class: 'kv help-kv' }, rows.flatMap(([k, v]) => [h('span', { class: 'cmdk' }, k), h('span', {}, v)]))])));
  }
  title() { return 'HELP — COMMAND REFERENCE'; }
}

export const VIEWS = {
  CHART: ChartView, DESC: DescView, BOOK: BookView, NEWS: NewsView,
  MOVERS: MoversView, HELP: HelpView,
  ...Object.fromEntries(Object.keys(MONITORS).map((k) => [k, MonitorView])),
};
export const GLOBAL_FUNCS = ['WORLD', 'EQUITY', 'FX', 'CMDTY', 'CRYPTO', 'RATES', 'MOVERS', 'NEWS', 'WATCH', 'HELP'];
