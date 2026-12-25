# Meridian Terminal

A terminal-style market workstation built as a server + client app. The Node server simulates a
multi-asset market and streams it over WebSocket; the browser client is a keyboard-driven,
multi-panel workspace. **All data is simulated. Nothing here is real market data.**

```
browser client  ──REST (snapshots, history, profile)──▶  Node server (express)
                ◀──WebSocket /ws (quotes 4x/s, depth 2x/s, headlines)──  market sim + news wire
```

## Run

```bash
node market-terminal/server/index.js
```

Open http://127.0.0.1:8787. Set `PORT` / `HOST` env vars to change the bind address; it binds to
localhost by default. It uses `express` and `ws`, which the parent repo already has installed (run
`npm install` inside `market-terminal/` to install them standalone).

## Commands

Type anywhere to reach the command line. A leading digit sends the command to that panel.

| Command | Does |
|---|---|
| `AAPL` | Load a security in the focused panel |
| `AAPL CHART 5M` | Candles + volume + SMA20; `1M`, `5M`, `1D` |
| `AAPL DESC` | Profile, 52w range, returns, realized vol, beta vs SPX |
| `AAPL BOOK` | 10-level order book |
| `AAPL NEWS` | Headlines for one security |
| `WORLD` `EQUITY` `FX` `CMDTY` `CRYPTO` `RATES` | Market monitors |
| `MOVERS` / `NEWS` | Gainers/losers/most active · all headlines |
| `WATCH` · `WATCH +TSLA` · `WATCH -TSLA` | Watch list |
| `3 NVDA BOOK` | Send to panel 3 |
| `LAYOUT 1\|2\|4\|6`, `MAX`, `RESET`, `HELP` / F1 | Workspace |

Click a ticker to open it in the next panel; Shift+click opens it in the same panel. The workspace
(layout, panels, watch list) is saved in localStorage.

## API

| Endpoint | Returns |
|---|---|
| `GET /api/securities` | Security master |
| `GET /api/quotes` · `/api/quote/:sym` | Quote snapshots |
| `GET /api/history/:sym?tf=1M\|5M\|1D&limit=` | OHLCV bars |
| `GET /api/profile/:sym` | Stats (52w, returns, vol, beta) |
| `GET /api/depth/:sym` | Order book (null for indices) |
| `GET /api/news?sym=&limit=` · `/api/search?q=` | Headlines · symbol search |

WebSocket `/ws`: send `{"op":"subscribe","symbols":"*"}` (or an array) and
`{"op":"depth","symbols":["AAPL"]}`. The server sends `{t:"q",d:[quotes]}`, `{t:"depth",d}` and `{t:"news",item}`.

## Simulation

Each security follows a mean-reverting log-price process around its session open, with a shared
equity factor (so stocks and indices move together and betas are meaningful). Intraday moves span
about one daily sigma before reverting. History covers 400 trading days plus 300 minutes intraday,
generated at startup. Headlines come from the market state (moves, ranges, breadth, new
highs and lows), so they never contradict the prices on screen. To use real data, swap `server/market.js`
for a provider that emits the same `ticks` events and quote shape.
