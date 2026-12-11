import assert from 'node:assert/strict';
import { snapshot, update, analyze, backtest, summarize } from './learn.mjs';
import { DEFAULTS, EARLY } from './strategy.mjs';

const now = Date.now();
const mk = (i, o = {}) => ({
  chainId: 'solana', url: 'u', priceUsd: '1', baseToken: { address: 'T' + i, symbol: 'S' + i },
  marketCap: 50_000, liquidity: { usd: 12_000 }, pairCreatedAt: now - 3 * 3600e3,
  volume: { h1: 40_000, m5: 5_000 }, txns: { h1: { buys: 300, sells: 150 }, m5: { buys: 40, sells: 20 } },
  priceChange: { h1: 10, m5: 5 }, ...o,
});

// outcomes
let c = snapshot(mk(1), now); update(c, 1.2, now + 1); update(c, 1.6, now + 2); assert.equal(c.outcome, 'win');
c = snapshot(mk(2), now); update(c, 0.65, now + 1); assert.equal(c.outcome, 'loss');
c = snapshot(mk(3), now); update(c, 1.1, now + 7 * 3600e3); assert.equal(c.outcome, 'flat'); assert.equal(c.last, 1.1);
// win counts only if +50% comes BEFORE -30%
c = snapshot(mk(4), now); update(c, 0.69, now + 1); update(c, 2, now + 2); assert.equal(c.outcome, 'loss');

// synthetic history: low 1h change pumps, high 1h change dumps
const C = {};
for (let i = 0; i < 90; i++) {
  const ch = i % 3 === 0 ? 5 : i % 3 === 1 ? 30 : 120;
  const s = snapshot(mk(i, { priceChange: { h1: ch, m5: 5 } }), now);
  update(s, ch === 5 ? 1.6 : ch === 30 ? 1.05 : 0.6, now + 7 * 3600e3);
  C['k' + i] = s;
}
const a = analyze(C);
const row = a.rows.find(r => r.name === 'price 1h %');
assert.ok(row.groups[0].evPct > 0 && row.groups[2].evPct < 0, 'low 1h change should look best');
assert.equal(a.all.n, 90);
// EARLY takes the +5% ones (all wins); momentum takes +5% too? it needs h1>=5 -> yes; and 30/120 within 150
const e = backtest(C, EARLY), m = backtest(C, { ...DEFAULTS, maxChangeH1: 150 });
assert.equal(e.n, 60);  // +5% and +30% groups, not the +120% one
assert.ok(m.n > e.n && m.evPct < e.evPct);
// fees are counted: a win at +50% with 2% fees each side is about +44%
assert.ok(Math.abs(summarize([{ outcome: 'win' }]).evPct - 44.1) < 0.2);
console.log('all learn tests pass');
