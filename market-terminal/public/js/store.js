// Client-side state and the socket connection. Views subscribe to store events
// ('quote', 'news', 'depth', 'status', 'watch') and unsubscribe when destroyed.
export const store = {
  secs: new Map(),
  list: [],
  quotes: new Map(),
  news: [],
  watch: [],
  status: 'connecting',
  listeners: new Map(),

  on(evt, fn) {
    if (!this.listeners.has(evt)) this.listeners.set(evt, new Set());
    this.listeners.get(evt).add(fn);
    return () => this.listeners.get(evt).delete(fn);
  },

  emit(evt, payload) {
    for (const fn of this.listeners.get(evt) || []) {
      try { fn(payload); } catch (err) { console.error(`[${evt}]`, err); }
    }
  },
};

export async function api(path) {
  const res = await fetch(path);
  if (!res.ok) throw new Error(`${res.status} ${path}`);
  return res.json();
}

let ws;
let retry = 0;
let depthSyms = [];

function send(msg) {
  if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
}

function setStatus(status) {
  store.status = status;
  store.emit('status', status);
}

export function connect() {
  ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
  ws.onopen = () => {
    retry = 0;
    setStatus('live');
    send({ op: 'subscribe', symbols: '*' });
    send({ op: 'depth', symbols: depthSyms });
  };
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.t === 'q') {
      for (const q of m.d) {
        store.quotes.set(q.s, q);
        store.emit('quote', q);
      }
    } else if (m.t === 'news') {
      store.news.unshift(m.item);
      if (store.news.length > 500) store.news.pop();
      store.emit('news', m.item);
    } else if (m.t === 'depth') {
      store.emit('depth', m.d);
    }
  };
  ws.onclose = () => {
    setStatus('reconnecting');
    setTimeout(connect, Math.min(10_000, 500 * 2 ** retry++));
  };
}

export function setDepthSymbols(syms) {
  const next = [...new Set(syms)].sort();
  if (next.join() === depthSyms.join()) return;
  depthSyms = next;
  send({ op: 'depth', symbols: depthSyms });
}
