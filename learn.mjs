// Learning log: every token the bot sees is recorded with its numbers at first sight,
// then followed for 6 hours. That gives a history to measure which signals really lead to pumps,
// and to backtest any set of filters on all of it (not only on the few trades the bot took).
import { scorePair } from './strategy.mjs';

export const WIN = 1.5, LOSS = 0.7, HORIZON_MS = 6 * 3600e3, KEEP_MS = 7 * 86400e3;

// compact copy of a DexScreener pair: enough to re-run scorePair() later
export function snapshot(p, now = Date.now()) {
  return {
    t0: now, sym: p.baseToken?.symbol, chain: p.chainId, addr: p.baseToken?.address, url: p.url,
    p0: Number(p.priceUsd),
    pair: {
      chainId: p.chainId, baseToken: { address: p.baseToken?.address, symbol: p.baseToken?.symbol },
      marketCap: p.marketCap ?? p.fdv, liquidity: { usd: p.liquidity?.usd }, pairCreatedAt: p.pairCreatedAt,
      volume: { h1: p.volume?.h1, m5: p.volume?.m5 },
      txns: { h1: { buys: p.txns?.h1?.buys, sells: p.txns?.h1?.sells }, m5: { buys: p.txns?.m5?.buys, sells: p.txns?.m5?.sells } },
      priceChange: { h1: p.priceChange?.h1, m5: p.priceChange?.m5, h6: p.priceChange?.h6 },
    },
    hi: 1, lo: 1, last: 1, outcome: null, rug: null,
  };
}

// follow the price: outcome = 'win' if it reached +50% before -30%, 'loss' if -30% came first,
// else at 6 hours 'flat' with the last return
export function update(c, price, now = Date.now()) {
  if (c.outcome || !(price > 0) || !(c.p0 > 0)) return c;
  const r = price / c.p0;
  c.last = r; c.hi = Math.max(c.hi, r); c.lo = Math.min(c.lo, r);
  if (r >= WIN) c.outcome = 'win';
  else if (r <= LOSS) c.outcome = 'loss';
  else if (now - c.t0 >= HORIZON_MS) c.outcome = 'flat';
  if (c.outcome) c.doneAt = now;
  return c;
}

export const done = cands => Object.values(cands).filter(c => c.outcome);

// expected result per trade for a set of finished candidates, with the same +50% / -30% exits and fees
export function summarize(list, feePct = 2) {
  const n = list.length;
  if (!n) return { n: 0, winPct: 0, lossPct: 0, evPct: 0 };
  const f = (1 - feePct / 100) / (1 + feePct / 100);
  const ret = c => (c.outcome === 'win' ? WIN : c.outcome === 'loss' ? LOSS : c.last) * f - 1;
  const w = list.filter(c => c.outcome === 'win').length, l = list.filter(c => c.outcome === 'loss').length;
  return { n, winPct: (w / n) * 100, lossPct: (l / n) * 100, evPct: (list.reduce((a, c) => a + ret(c), 0) / n) * 100 };
}

const FEATURES = {
  'price 1h %': c => c.pair.priceChange.h1,
  'price 5m %': c => c.pair.priceChange.m5,
  'market cap $': c => c.pair.marketCap,
  'liquidity / mcap': c => c.pair.liquidity.usd / c.pair.marketCap,
  'age (hours)': c => (c.t0 - c.pair.pairCreatedAt) / 3600e3,
  'buys/sells 1h': c => c.pair.txns.h1.buys / Math.max(1, c.pair.txns.h1.sells),
  'buys/sells 5m': c => c.pair.txns.m5.buys / Math.max(1, c.pair.txns.m5.sells),
  'volume acceleration': c => (c.pair.volume.m5 * 12) / Math.max(1, c.pair.volume.h1),
};

// split each feature in 3 equal groups (low / mid / high) and compare their results
export function analyze(cands, feePct = 2) {
  const list = done(cands).filter(c => c.rug !== true);
  const rows = [];
  for (const [name, fn] of Object.entries(FEATURES)) {
    const vals = list.map(c => ({ c, v: Number(fn(c)) })).filter(x => Number.isFinite(x.v)).sort((a, b) => a.v - b.v);
    if (vals.length < 30) continue;
    const third = Math.floor(vals.length / 3);
    const groups = [vals.slice(0, third), vals.slice(third, 2 * third), vals.slice(2 * third)];
    rows.push({
      name,
      groups: groups.map(g => ({ from: g[0].v, to: g[g.length - 1].v, ...summarize(g.map(x => x.c), feePct) })),
    });
  }
  return { all: summarize(list, feePct), rows };
}

// how a strategy WOULD have done on every finished candidate (backtest)
export function backtest(cands, cfg) {
  const list = done(cands).filter(c => c.rug !== true && scorePair({ ...c.pair, _news: c.news }, cfg, c.t0).ok);
  return summarize(list, cfg.feePct);
}

export function prune(cands, now = Date.now()) {
  for (const [k, c] of Object.entries(cands)) if (now - c.t0 > KEEP_MS) delete cands[k];
}
