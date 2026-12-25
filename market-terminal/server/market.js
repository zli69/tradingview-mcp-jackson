// Simulated multi-asset market. Every security follows a mean-reverting log-price
// process (Ornstein-Uhlenbeck around the session open) with a shared equity factor,
// so stocks and indices move together and intraday ranges stay plausible.
import { EventEmitter } from 'node:events';

export const TICK_MS = 250;
const MIN = 60_000;
const DAY = 86_400_000;
const TICK_PROB = 0.6;                    // chance a security prints on a given cycle
const TICKS_PER_MIN = (MIN / TICK_MS) * TICK_PROB;
const MINUTES_TO_DAILY_SD = 60;           // intraday path covers one daily sigma in ~1h, then mean-reverts
const SEED_MINUTES = 300;                 // intraday history generated at startup
const MAX_MINUTE_BARS = 3000;
const DAILY_HISTORY = 400;
const AVG_PRINT = 1.6;                    // E[0.1 + U^3 * 6], mean print size in lots
const EXTREME_NEWS_GAP = 180_000;

// lot: size of one print (0 = no volume reported), spreadBps: quoted spread, depthUnit: book size scale
const TYPE_PARAMS = {
  EQUITY: { lot: 250, spreadBps: 2, depthUnit: 400 },
  INDEX: { lot: 0, spreadBps: 1, depthUnit: 0 },
  FX: { lot: 0, spreadBps: 0.6, depthUnit: 5 },
  CMDTY: { lot: 4, spreadBps: 2, depthUnit: 20 },
  CRYPTO: { lot: 0.4, spreadBps: 3, depthUnit: 2 },
  RATES: { lot: 0, spreadBps: 6, depthUnit: 50 },
};

// [symbol, name, type, exchange, currency, start price, annual vol, sector, decimals]
const UNIVERSE = [
  ['SPX', 'S&P 500 INDEX', 'INDEX', 'CBOE', 'USD', 5870, 0.14, 'US Large Cap', 2],
  ['NDX', 'NASDAQ 100 INDEX', 'INDEX', 'NASDAQ', 'USD', 20650, 0.19, 'US Large Cap Growth', 2],
  ['DJI', 'DOW JONES INDUSTRIAL AVERAGE', 'INDEX', 'NYSE', 'USD', 43200, 0.13, 'US Blue Chip', 2],
  ['RUT', 'RUSSELL 2000 INDEX', 'INDEX', 'FTSE RUSSELL', 'USD', 2310, 0.21, 'US Small Cap', 2],
  ['UKX', 'FTSE 100 INDEX', 'INDEX', 'LSE', 'GBP', 8250, 0.12, 'UK Large Cap', 2],
  ['DAX', 'DAX INDEX', 'INDEX', 'XETRA', 'EUR', 19400, 0.15, 'German Large Cap', 2],
  ['NKY', 'NIKKEI 225', 'INDEX', 'TSE', 'JPY', 38900, 0.19, 'Japan Large Cap', 2],
  ['HSI', 'HANG SENG INDEX', 'INDEX', 'HKEX', 'HKD', 19800, 0.24, 'Hong Kong Large Cap', 2],

  ['AAPL', 'APPLE INC', 'EQUITY', 'NASDAQ', 'USD', 228.4, 0.26, 'Technology', 2],
  ['MSFT', 'MICROSOFT CORP', 'EQUITY', 'NASDAQ', 'USD', 441.2, 0.24, 'Technology', 2],
  ['NVDA', 'NVIDIA CORP', 'EQUITY', 'NASDAQ', 'USD', 131.7, 0.48, 'Technology', 2],
  ['AMZN', 'AMAZON.COM INC', 'EQUITY', 'NASDAQ', 'USD', 198.3, 0.3, 'Consumer Discretionary', 2],
  ['GOOGL', 'ALPHABET INC-CL A', 'EQUITY', 'NASDAQ', 'USD', 176.9, 0.28, 'Communication Services', 2],
  ['META', 'META PLATFORMS INC', 'EQUITY', 'NASDAQ', 'USD', 583.1, 0.34, 'Communication Services', 2],
  ['TSLA', 'TESLA INC', 'EQUITY', 'NASDAQ', 'USD', 251.4, 0.55, 'Consumer Discretionary', 2],
  ['JPM', 'JPMORGAN CHASE & CO', 'EQUITY', 'NYSE', 'USD', 224.6, 0.22, 'Financials', 2],
  ['V', 'VISA INC-CLASS A', 'EQUITY', 'NYSE', 'USD', 312.8, 0.18, 'Financials', 2],
  ['XOM', 'EXXON MOBIL CORP', 'EQUITY', 'NYSE', 'USD', 117.8, 0.24, 'Energy', 2],
  ['JNJ', 'JOHNSON & JOHNSON', 'EQUITY', 'NYSE', 'USD', 158.2, 0.16, 'Health Care', 2],
  ['UNH', 'UNITEDHEALTH GROUP INC', 'EQUITY', 'NYSE', 'USD', 556.3, 0.24, 'Health Care', 2],
  ['WMT', 'WALMART INC', 'EQUITY', 'NYSE', 'USD', 89.4, 0.18, 'Consumer Staples', 2],
  ['KO', 'COCA-COLA CO', 'EQUITY', 'NYSE', 'USD', 63.1, 0.14, 'Consumer Staples', 2],
  ['BA', 'BOEING CO', 'EQUITY', 'NYSE', 'USD', 154.6, 0.38, 'Industrials', 2],
  ['CAT', 'CATERPILLAR INC', 'EQUITY', 'NYSE', 'USD', 382.5, 0.28, 'Industrials', 2],

  ['EURUSD', 'EURO / US DOLLAR', 'FX', 'OTC', 'USD', 1.0842, 0.07, 'G10 FX', 4],
  ['GBPUSD', 'BRITISH POUND / US DOLLAR', 'FX', 'OTC', 'USD', 1.271, 0.08, 'G10 FX', 4],
  ['USDJPY', 'US DOLLAR / JAPANESE YEN', 'FX', 'OTC', 'JPY', 151.3, 0.09, 'G10 FX', 3],
  ['AUDUSD', 'AUSTRALIAN DOLLAR / US DOLLAR', 'FX', 'OTC', 'USD', 0.659, 0.1, 'G10 FX', 4],
  ['USDCAD', 'US DOLLAR / CANADIAN DOLLAR', 'FX', 'OTC', 'CAD', 1.387, 0.06, 'G10 FX', 4],
  ['USDCHF', 'US DOLLAR / SWISS FRANC', 'FX', 'OTC', 'CHF', 0.882, 0.07, 'G10 FX', 4],

  ['CL1', 'WTI CRUDE OIL FRONT MONTH', 'CMDTY', 'NYMEX', 'USD', 71.2, 0.35, 'Energy', 2],
  ['BZ1', 'BRENT CRUDE FRONT MONTH', 'CMDTY', 'ICE', 'USD', 75.1, 0.33, 'Energy', 2],
  ['NG1', 'NATURAL GAS FRONT MONTH', 'CMDTY', 'NYMEX', 'USD', 2.95, 0.6, 'Energy', 3],
  ['GC1', 'GOLD FRONT MONTH', 'CMDTY', 'COMEX', 'USD', 2650, 0.15, 'Precious Metals', 1],
  ['SI1', 'SILVER FRONT MONTH', 'CMDTY', 'COMEX', 'USD', 31.2, 0.28, 'Precious Metals', 3],
  ['HG1', 'COPPER FRONT MONTH', 'CMDTY', 'COMEX', 'USD', 4.32, 0.22, 'Industrial Metals', 4],

  ['BTCUSD', 'BITCOIN / US DOLLAR', 'CRYPTO', 'SPOT', 'USD', 96500, 0.55, 'Digital Assets', 1],
  ['ETHUSD', 'ETHER / US DOLLAR', 'CRYPTO', 'SPOT', 'USD', 3420, 0.65, 'Digital Assets', 2],
  ['SOLUSD', 'SOLANA / US DOLLAR', 'CRYPTO', 'SPOT', 'USD', 192, 0.8, 'Digital Assets', 2],

  ['US2Y', 'US TREASURY 2Y YIELD', 'RATES', 'OTC', 'USD', 4.21, 0.1, 'Government Bonds', 3],
  ['US10Y', 'US TREASURY 10Y YIELD', 'RATES', 'OTC', 'USD', 4.38, 0.08, 'Government Bonds', 3],
  ['US30Y', 'US TREASURY 30Y YIELD', 'RATES', 'OTC', 'USD', 4.58, 0.07, 'Government Bonds', 3],
  ['DE10Y', 'GERMANY 10Y BUND YIELD', 'RATES', 'OTC', 'EUR', 2.31, 0.12, 'Government Bonds', 3],
];

function gauss() {
  let u = 0, v = 0;
  while (!u) u = Math.random();
  while (!v) v = Math.random();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

const round = (v, dp) => Math.round(v * 10 ** dp) / 10 ** dp;
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
const logReturns = (closes) => closes.slice(1).map((c, i) => Math.log(c / closes[i]));

function tradingDaysBefore(t, n) {
  const days = [];
  for (let d = t - DAY; days.length < n; d -= DAY) {
    const wd = new Date(d).getUTCDay();
    if (wd !== 0 && wd !== 6) days.push(d);
  }
  return days.reverse();
}

function aggregate(bars, period) {
  const out = [];
  for (const b of bars) {
    const t = Math.floor(b.t / period) * period;
    const last = out.at(-1);
    if (last && last.t === t) {
      last.h = Math.max(last.h, b.h);
      last.l = Math.min(last.l, b.l);
      last.c = b.c;
      last.v += b.v;
    } else {
      out.push({ ...b, t });
    }
  }
  return out;
}

export class Market extends EventEmitter {
  constructor() {
    super();
    this.secs = new Map();
    const now = Date.now();
    this.today = Math.floor(now / DAY) * DAY;
    const days = tradingDaysBefore(this.today, DAILY_HISTORY);
    const dailyFactor = days.map(() => gauss());

    for (const [sym, name, type, exch, ccy, price, vol, sector, dp] of UNIVERSE) {
      const rho = type === 'EQUITY' ? 0.55 : type === 'INDEX' ? (ccy === 'USD' ? 0.9 : 0.5) : 0;
      const dailySigma = vol / Math.sqrt(252);
      const sigmaTick = dailySigma / Math.sqrt(MINUTES_TO_DAILY_SD * TICKS_PER_MIN);
      const s = {
        sym, name, type, exch, ccy, sector, dp, rho, dailySigma, sigmaTick,
        ...TYPE_PARAMS[type],
        // OU stationary sd = sigmaTick / sqrt(2 kappa); pin it to one daily sigma
        kappa: sigmaTick ** 2 / (2 * dailySigma ** 2),
        minutes: [],
        extremeNewsAt: 0,
      };
      s.daily = this.buildDaily(s, price, days, dailyFactor);
      s.prev = s.daily.at(-1).c;
      s.open = round(s.prev * Math.exp(dailySigma * 0.3 * gauss()), dp);
      s.anchor = Math.log(s.open);
      s.price = s.last = s.high = s.low = s.open;
      s.volume = 0;
      s.time = now;
      this.secs.set(sym, s);
    }

    for (let t = now - SEED_MINUTES * MIN; t < now; t += TICK_MS) this.cycle(t, false);
    setInterval(() => this.cycle(Date.now(), true), TICK_MS);
  }

  buildDaily(s, endPrice, days, factor) {
    const raw = [];
    let p = 1;
    for (let i = 0; i < days.length; i++) {
      const z = s.rho * factor[i] + Math.sqrt(1 - s.rho ** 2) * gauss();
      const o = p * Math.exp(s.dailySigma * 0.25 * gauss());
      const c = o * Math.exp(s.dailySigma * z);
      const ext = s.dailySigma * 0.5;
      raw.push({
        t: days[i], o, c,
        h: Math.max(o, c) * Math.exp(Math.abs(gauss()) * ext),
        l: Math.min(o, c) * Math.exp(-Math.abs(gauss()) * ext),
        v: s.lot * AVG_PRINT * TICKS_PER_MIN * 390 * (0.6 + Math.random() * 0.8),
      });
      p = c;
    }
    // walk was built from 1.0; rescale so the last close lands on the configured price
    const k = endPrice / p;
    return raw.map((b) => ({
      t: b.t, o: round(b.o * k, s.dp), h: round(b.h * k, s.dp), l: round(b.l * k, s.dp), c: round(b.c * k, s.dp),
      v: Math.round(b.v),
    }));
  }

  cycle(t, live) {
    const factor = gauss();
    const changed = [];
    for (const s of this.secs.values()) {
      if (Math.random() > TICK_PROB) continue;
      this.step(s, t, factor, live);
      if (live) changed.push(this.quote(s));
    }
    if (live && changed.length) this.emit('ticks', changed);
  }

  step(s, t, factor, live) {
    const z = s.rho * factor + Math.sqrt(1 - s.rho ** 2) * gauss();
    const jump = Math.random() < 2e-4 ? gauss() * s.sigmaTick * 30 : 0;
    const x = Math.log(s.price);
    s.price = Math.exp(x - s.kappa * (x - s.anchor) + s.sigmaTick * z + jump);

    const px = round(s.price, s.dp);
    const size = s.lot * (0.1 + Math.random() ** 3 * 6);
    s.last = px;
    s.volume += size;
    s.time = t;

    if (px > s.high || px < s.low) {
      const kind = px > s.high ? 'high' : 'low';
      if (kind === 'high') s.high = px; else s.low = px;
      if (live && t - s.extremeNewsAt > EXTREME_NEWS_GAP) {
        s.extremeNewsAt = t;
        this.emit('extreme', { kind, sym: s.sym });
      }
    }

    const bt = Math.floor(t / MIN) * MIN;
    const bar = s.minutes.at(-1);
    if (!bar || bar.t !== bt) {
      s.minutes.push({ t: bt, o: px, h: px, l: px, c: px, v: size });
      if (s.minutes.length > MAX_MINUTE_BARS) s.minutes.shift();
    } else {
      bar.h = Math.max(bar.h, px);
      bar.l = Math.min(bar.l, px);
      bar.c = px;
      bar.v += size;
    }
  }

  get(sym) {
    return this.secs.get(String(sym).toUpperCase());
  }

  info(s) {
    const { sym, name, type, exch, ccy, sector, dp } = s;
    return { sym, name, type, exch, ccy, sector, dp };
  }

  list() {
    return [...this.secs.values()].map((s) => this.info(s));
  }

  quote(s) {
    const tick = 10 ** -s.dp;
    const half = Math.max(tick, (s.last * s.spreadBps) / 2e4);
    const bid = round(s.last - half, s.dp);
    let ask = round(s.last + half, s.dp);
    if (ask <= bid) ask = round(bid + tick, s.dp);
    const chg = s.last - s.prev;
    return {
      s: s.sym, last: s.last, bid, ask, open: s.open, high: s.high, low: s.low, prev: s.prev,
      chg: round(chg, s.dp + 2), chgPct: round((chg / s.prev) * 100, 4), vol: Math.round(s.volume), time: s.time,
    };
  }

  quotes() {
    return [...this.secs.values()].map((s) => this.quote(s));
  }

  todayBar(s) {
    return { t: this.today, o: s.open, h: s.high, l: s.low, c: s.last, v: Math.round(s.volume) };
  }

  history(s, tf, limit) {
    let bars;
    if (tf === '1D') bars = [...s.daily, this.todayBar(s)];
    else if (tf === '5M') bars = aggregate(s.minutes, 5 * MIN);
    else bars = s.minutes;
    return bars.slice(-limit).map((b) => ({ ...b, v: Math.round(b.v) }));
  }

  profile(s) {
    const bars = [...s.daily, this.todayBar(s)];
    const closes = bars.map((b) => b.c);
    const year = bars.slice(-252);
    const ret = (n) => (closes.length > n ? (s.last / closes.at(-1 - n) - 1) * 100 : null);
    const r30 = logReturns(closes.slice(-31));
    const m30 = mean(r30);
    const rv30 = Math.sqrt(mean(r30.map((r) => (r - m30) ** 2)) * 252) * 100;

    let beta = null;
    const spx = this.secs.get('SPX');
    if (s.type === 'EQUITY' && spx) {
      const rs = logReturns(closes.slice(-253));
      const rm = logReturns([...spx.daily, this.todayBar(spx)].map((b) => b.c).slice(-253));
      const ms = mean(rs), mm = mean(rm);
      const cov = mean(rs.map((r, i) => (r - ms) * (rm[i] - mm)));
      const varM = mean(rm.map((r) => (r - mm) ** 2));
      beta = cov / varM;
    }

    return {
      ...this.info(s),
      hi52: Math.max(...year.map((b) => b.h)),
      lo52: Math.min(...year.map((b) => b.l)),
      ret1m: ret(21), ret3m: ret(63), ret1y: ret(252),
      rv30,
      avgVol30: s.lot ? mean(s.daily.slice(-30).map((b) => b.v)) : null,
      beta,
    };
  }

  depth(s, levels = 10) {
    if (!s.depthUnit) return null;
    const q = this.quote(s);
    const step = Math.max(10 ** -s.dp, (s.last * s.spreadBps) / 1e4);
    const side = (from, dir) => Array.from({ length: levels }, (_, i) => ({
      px: round(from + dir * i * step, s.dp),
      sz: round(s.depthUnit * (0.3 + Math.random() * 1.4) * (1 + i * 0.3), 3),
    }));
    return { s: s.sym, bids: side(q.bid, -1), asks: side(q.ask, 1), time: s.time };
  }
}
