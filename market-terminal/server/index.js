// HTTP + WebSocket server. REST serves snapshots and history; the socket streams
// quotes, order-book depth and headlines to every connected client.
import express from 'express';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { Market } from './market.js';
import { NewsWire } from './news.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 8787;
const HOST = process.env.HOST || '127.0.0.1';
const DEPTH_MS = 500;
const MAX_BUFFERED = 1 << 20;

const market = new Market();
const news = new NewsWire(market);

const app = express();
app.disable('x-powered-by');
app.use(express.static(path.join(__dirname, '..', 'public')));

const withSec = (handler) => (req, res) => {
  const s = market.get(req.params.sym);
  if (!s) return res.status(404).json({ error: `unknown security ${req.params.sym}` });
  res.json(handler(s, req));
};
const clampInt = (v, def, max) => Math.min(max, Math.max(1, Number.parseInt(v, 10) || def));

app.get('/api/securities', (req, res) => res.json(market.list()));
app.get('/api/quotes', (req, res) => res.json(market.quotes()));
app.get('/api/quote/:sym', withSec((s) => market.quote(s)));
app.get('/api/profile/:sym', withSec((s) => market.profile(s)));
app.get('/api/depth/:sym', withSec((s) => market.depth(s)));
app.get('/api/history/:sym', withSec((s, req) => {
  const tf = ['1M', '5M', '1D'].includes(req.query.tf) ? req.query.tf : '1M';
  return { sym: s.sym, tf, bars: market.history(s, tf, clampInt(req.query.limit, 1000, 3000)) };
}));
app.get('/api/news', (req, res) => {
  const sym = req.query.sym ? String(req.query.sym).toUpperCase() : undefined;
  res.json(news.list({ sym, limit: clampInt(req.query.limit, 100, 500) }));
});
app.get('/api/search', (req, res) => {
  const q = String(req.query.q || '').toUpperCase();
  res.json(market.list().filter((s) => s.sym.startsWith(q) || s.name.includes(q)).slice(0, 10));
});

const server = createServer(app);
const wss = new WebSocket.Server({ server, path: '/ws' });

function send(ws, payload) {
  if (ws.readyState === WebSocket.OPEN && ws.bufferedAmount < MAX_BUFFERED) ws.send(payload);
}

wss.on('connection', (ws) => {
  ws.alive = true;
  ws.subs = new Set();
  ws.all = false;
  ws.depth = new Set();
  ws.on('pong', () => { ws.alive = true; });
  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    const syms = Array.isArray(msg.symbols) ? msg.symbols.map((x) => String(x).toUpperCase()) : [];
    if (msg.op === 'subscribe') {
      if (msg.symbols === '*') ws.all = true;
      else syms.forEach((x) => ws.subs.add(x));
    } else if (msg.op === 'unsubscribe') {
      if (msg.symbols === '*') ws.all = false;
      else syms.forEach((x) => ws.subs.delete(x));
    } else if (msg.op === 'depth') {
      ws.depth = new Set(syms.filter((x) => market.get(x)));
    }
  });
  send(ws, JSON.stringify({ t: 'hello', time: Date.now() }));
});

market.on('ticks', (quotes) => {
  const everything = JSON.stringify({ t: 'q', d: quotes });
  for (const ws of wss.clients) {
    if (ws.all) send(ws, everything);
    else if (ws.subs.size) {
      const mine = quotes.filter((q) => ws.subs.has(q.s));
      if (mine.length) send(ws, JSON.stringify({ t: 'q', d: mine }));
    }
  }
});

news.on('item', (item) => {
  const payload = JSON.stringify({ t: 'news', item });
  for (const ws of wss.clients) send(ws, payload);
});

setInterval(() => {
  for (const ws of wss.clients) {
    for (const sym of ws.depth) {
      const d = market.depth(market.get(sym));
      if (d) send(ws, JSON.stringify({ t: 'depth', d }));
    }
  }
}, DEPTH_MS);

setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.alive) { ws.terminate(); continue; }
    ws.alive = false;
    ws.ping();
  }
}, 30_000);

server.listen(PORT, HOST, () => {
  console.log(`Meridian terminal server on http://${HOST}:${PORT}  (${market.secs.size} securities, simulated data)`);
});
