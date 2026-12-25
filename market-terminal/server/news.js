// Synthetic headline wire. Every headline is derived from the simulated market state
// (moves, ranges, breadth, extremes), so the wire never contradicts the prices on screen.
import { EventEmitter } from 'node:events';

const MAX_ITEMS = 500;
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const signed = (v, dp = 2) => `${v >= 0 ? '+' : ''}${v.toFixed(dp)}`;

export class NewsWire extends EventEmitter {
  constructor(market) {
    super();
    this.market = market;
    this.items = [];
    this.seq = 0;
    market.on('extreme', ({ kind, sym }) => this.extreme(kind, market.get(sym)));
    for (let i = 0; i < 12; i++) this.publish(this.generate(), Date.now() - (12 - i) * 45_000);
    this.schedule();
  }

  schedule() {
    setTimeout(() => {
      this.publish(this.generate());
      this.schedule();
    }, 3000 + Math.random() * 6000);
  }

  of(type) {
    return [...this.market.secs.values()].filter((s) => s.type === type);
  }

  px(s, v = s.last) {
    return v.toFixed(s.dp);
  }

  generate() {
    const gens = [
      () => this.sessionMove(pick([...this.of('EQUITY'), ...this.of('EQUITY'), ...this.of('CMDTY'), ...this.of('CRYPTO')])),
      () => this.breadth(),
      () => this.fxRange(pick(this.of('FX'))),
      () => this.yieldMove(pick(this.of('RATES'))),
      () => this.mostActive(),
      () => this.rangePosition(pick([...this.of('INDEX'), ...this.of('EQUITY')])),
      () => this.sectorLeader(),
    ];
    return pick(gens)();
  }

  sessionMove(s) {
    const q = this.market.quote(s);
    const dir = q.chgPct >= 0 ? (q.chgPct > 1.5 ? 'JUMPS' : 'RISES') : q.chgPct < -1.5 ? 'SLIDES' : 'FALLS';
    return {
      syms: [s.sym],
      headline: `${s.name} ${dir} ${Math.abs(q.chgPct).toFixed(2)}% ON SESSION; LAST ${this.px(s)}`,
      hot: Math.abs(q.chgPct) > 2,
    };
  }

  breadth() {
    const eq = this.of('EQUITY').map((s) => this.market.quote(s));
    const adv = eq.filter((q) => q.chg > 0).length;
    const dec = eq.filter((q) => q.chg < 0).length;
    const spx = this.market.quote(this.market.get('SPX'));
    return {
      syms: ['SPX'],
      headline: `US EQUITY BREADTH: ${adv} ADVANCING, ${dec} DECLINING; S&P 500 ${signed(spx.chgPct)}%`,
      hot: false,
    };
  }

  fxRange(s) {
    return {
      syms: [s.sym],
      headline: `${s.sym.slice(0, 3)}/${s.sym.slice(3)} AT ${this.px(s)}; SESSION RANGE ${this.px(s, s.low)}-${this.px(s, s.high)}`,
      hot: false,
    };
  }

  yieldMove(s) {
    const bp = (s.last - s.prev) * 100;
    return {
      syms: [s.sym],
      headline: `${s.name} ${bp >= 0 ? 'UP' : 'DOWN'} ${Math.abs(bp).toFixed(1)} BP AT ${this.px(s)}%`,
      hot: Math.abs(bp) > 6,
    };
  }

  mostActive() {
    const s = this.of('EQUITY').sort((a, b) => b.volume * b.last - a.volume * a.last)[0];
    const notional = (s.volume * s.last) / 1e6;
    return {
      syms: [s.sym],
      headline: `${s.sym} LEADS US EQUITY TURNOVER WITH $${notional.toFixed(1)}M TRADED; ${signed(this.market.quote(s).chgPct)}%`,
      hot: false,
    };
  }

  rangePosition(s) {
    const span = s.high - s.low;
    if (span <= 0) return this.breadth();
    const pos = ((s.last - s.low) / span) * 100;
    const where = pos > 85 ? 'NEAR SESSION HIGH' : pos < 15 ? 'NEAR SESSION LOW' : 'MID-RANGE';
    return {
      syms: [s.sym],
      headline: `${s.name} TRADES ${where} (${pos.toFixed(0)}% OF ${this.px(s, s.low)}-${this.px(s, s.high)})`,
      hot: false,
    };
  }

  sectorLeader() {
    const bySector = new Map();
    for (const s of this.of('EQUITY')) {
      const q = this.market.quote(s);
      const arr = bySector.get(s.sector) || [];
      arr.push(q.chgPct);
      bySector.set(s.sector, arr);
    }
    const ranked = [...bySector].map(([k, v]) => [k, v.reduce((a, b) => a + b, 0) / v.length]).sort((a, b) => b[1] - a[1]);
    const [top, topChg] = ranked[0];
    const [bot, botChg] = ranked.at(-1);
    return {
      syms: [],
      headline: `SECTOR WATCH: ${top.toUpperCase()} LEADS (${signed(topChg)}%), ${bot.toUpperCase()} LAGS (${signed(botChg)}%)`,
      hot: false,
    };
  }

  extreme(kind, s) {
    this.publish({
      syms: [s.sym],
      headline: `${s.name} HITS NEW SESSION ${kind.toUpperCase()} AT ${this.px(s)}`,
      hot: true,
    });
  }

  publish(item, time = Date.now()) {
    const full = { id: ++this.seq, time, source: 'SIM WIRE', ...item };
    this.items.unshift(full);
    if (this.items.length > MAX_ITEMS) this.items.pop();
    this.emit('item', full);
  }

  list({ sym, limit = 100 } = {}) {
    const items = sym ? this.items.filter((i) => i.syms.includes(sym)) : this.items;
    return items.slice(0, limit);
  }
}
