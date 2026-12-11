import assert from 'node:assert/strict';
import { DEFAULTS, EARLY, scorePair, openPosition, step, stats } from './strategy.mjs';

const now = Date.now();
const pair = (o = {}) => ({
  chainId: 'solana', url: 'https://dexscreener.com/solana/x', priceUsd: '0.001',
  baseToken: { address: 'AAA', symbol: 'TEST' }, marketCap: 80_000, liquidity: { usd: 20_000 },
  pairCreatedAt: now - 3 * 3600e3, volume: { h1: 50_000 }, txns: { h1: { buys: 200, sells: 100 } },
  priceChange: { h1: 30, m5: 2 }, ...o,
});

// good token passes
assert.equal(scorePair(pair(), DEFAULTS, now).ok, true);
// already pumped +400% in 1h: never
assert.equal(scorePair(pair({ priceChange: { h1: 400, m5: 5 } }), DEFAULTS, now).ok, false);
// thin liquidity: never
assert.equal(scorePair(pair({ liquidity: { usd: 2_000 } }), DEFAULTS, now).ok, false);
// mostly sells: fails buy pressure + others -> below score
assert.equal(scorePair(pair({ txns: { h1: { buys: 30, sells: 200 } }, priceChange: { h1: -20, m5: -15 } }), DEFAULTS, now).ok, false);
// falling -50% in 1h with lots of buys: never (bug seen live)
assert.equal(scorePair(pair({ priceChange: { h1: -50.7, m5: 1 }, txns: { h1: { buys: 7624, sells: 2823 } } }), DEFAULTS, now).ok, false);
// flat +0% in 1h: never
assert.equal(scorePair(pair({ priceChange: { h1: 0.03, m5: 0 } }), DEFAULTS, now).ok, false);
// 2 minutes old: age check fails but can still pass on score 7/8 -> ok stays true only if score >= 6
assert.equal(scorePair(pair({ pairCreatedAt: now - 120e3 }), DEFAULTS, now).score, 7);

// exits: +100% sells half, then trailing 30%
const cfg = { ...DEFAULTS, feePct: 0 };
let p = openPosition(pair(), cfg, now);
let ev = step(p, 0.002, cfg, now);
assert.equal(ev[0].type, 'tp1'); assert.equal(p.tp1Done, true);
assert.ok(Math.abs(p.realized - 100) < 1e-9);               // money back
step(p, 0.004, cfg, now);                                    // peak 0.004
ev = step(p, 0.0027, cfg, now);                              // -32.5% from peak
assert.equal(ev[0].type, 'trail'); assert.equal(p.closed, true);
assert.ok(Math.abs(p.realized - (100 + 50000 * 0.0027)) < 1e-6);

// stop loss before TP1
p = openPosition(pair(), cfg, now);
ev = step(p, 0.0007, cfg, now);
assert.equal(ev[0].type, 'stop'); assert.ok(Math.abs(p.realized - 70) < 1e-9);

// timeout
p = openPosition(pair(), cfg, now);
ev = step(p, 0.0011, cfg, now + 25 * 3600e3);
assert.equal(ev[0].type, 'timeout');

// fees are counted
const f = openPosition(pair(), DEFAULTS, now);
step(f, 0.001, DEFAULTS, now + 25 * 3600e3);
assert.ok(f.realized < 100 && f.realized > 95);

const st = stats([p, f]);
assert.equal(st.trades, 2);
// EARLY: starting to move with accelerating buying -> yes
const early = pair({ priceChange: { h1: 12, m5: 6 }, volume: { h1: 30_000, m5: 5_000 }, txns: { h1: { buys: 200, sells: 100 }, m5: { buys: 40, sells: 20 } } });
assert.equal(scorePair(early, EARLY, now).ok, true);
// EARLY: already +30% in 1h but volume slowing down -> no
assert.equal(scorePair(pair({ priceChange: { h1: 30, m5: 2 }, volume: { h1: 50_000, m5: 1_000 }, txns: { h1: { buys: 200, sells: 100 }, m5: { buys: 40, sells: 20 } } }), EARLY, now).ok, false);
// EARLY: spiking +40% in 5 min -> no (too late)
assert.equal(scorePair({ ...early, priceChange: { h1: 35, m5: 40 } }, EARLY, now).ok, false);
// EARLY: sellers winning in last 5 min -> no
assert.equal(scorePair({ ...early, txns: { h1: { buys: 200, sells: 100 }, m5: { buys: 10, sells: 30 } } }, EARLY, now).ok, false);
// momentum strategy unchanged by the new fields
assert.equal(scorePair(pair(), DEFAULTS, now).ok, true);
// ids are per strategy
assert.notEqual(openPosition(pair(), DEFAULTS, now, 'A').id, openPosition(pair(), EARLY, now, 'B').id);
console.log('all strategy tests pass');

// DIP: proven coin, -65% in 24 h, bouncing now -> buy
import { DIP } from './strategy.mjs';
const dip = (o = {}) => ({ chainId: 'solana', baseToken: { address: 'D', symbol: 'DIP' }, priceUsd: '1', marketCap: 2_000_000,
  liquidity: { usd: 250_000 }, pairCreatedAt: now - 5 * 86400e3, volume: { h24: 3_000_000, h1: 80_000, m5: 9_000 },
  txns: { h1: { buys: 400, sells: 300 }, m5: { buys: 40, sells: 30 } }, priceChange: { h24: -65, h1: 6, m5: 1.5 }, ...o });
assert.equal(scorePair(dip(), DIP, now).ok, true);
assert.equal(scorePair(dip({ priceChange: { h24: -30, h1: 6, m5: 1.5 } }), DIP, now).ok, false);   // not a 60% dip
assert.equal(scorePair(dip({ priceChange: { h24: -95, h1: 6, m5: 1.5 } }), DIP, now).ok, false);   // dead
assert.equal(scorePair(dip({ priceChange: { h24: -65, h1: -8, m5: -2 } }), DIP, now).ok, false);   // still falling
assert.equal(scorePair(dip({ pairCreatedAt: now - 3 * 3600e3 }), DIP, now).ok, false);            // too new, not proven
assert.equal(scorePair(dip({ liquidity: { usd: 5_000 } }), DIP, now).ok, false);                   // liquidity pulled
assert.equal(scorePair(dip({ txns: { h1: { buys: 100, sells: 400 } } }), DIP, now).ok, false);    // sellers still winning
console.log('dip tests pass');

// OG: runner BEAVER pumping today -> find the oldest BEAVER and buy it if still cheap
import { OG, isRunner, pickOG } from './strategy.mjs';
const run = { chainId: 'solana', baseToken: { address: 'RUN', symbol: 'BEAVER', name: 'Beaver' }, marketCap: 230_000, pairCreatedAt: now - 2 * 3600e3,
  volume: { h1: 90_000 }, priceChange: { h24: 900, h6: 900, h1: 200, m5: 3 } };
assert.equal(isRunner(run, OG, now), true);
assert.equal(isRunner({ ...run, marketCap: 50_000 }, OG, now), false);
const og = (o = {}) => ({ chainId: 'solana', baseToken: { address: 'OLD', symbol: 'beaver', name: 'Beaver Coin' }, marketCap: 9_000, liquidity: { usd: 8_000 },
  pairCreatedAt: now - 200 * 86400e3, volume: { h1: 2_000 }, txns: { h1: { buys: 20, sells: 12 } }, priceChange: { h1: 15, m5: 2 }, ...o });
const copy = { ...og(), baseToken: { address: 'CPY', symbol: 'BEAVER', name: 'Beaver' }, pairCreatedAt: now - 30 * 60e3 };
const other = { ...og(), baseToken: { address: 'XX', symbol: 'BEAR', name: 'Bear' }, pairCreatedAt: now - 900 * 86400e3 };
const fo = pickOG([copy, run, other, og()], run, OG);
assert.equal(fo.og.baseToken.address, 'OLD');       // oldest same-name coin, not the newer copy, not BEAR
assert.equal(pickOG([copy, run], run, OG), null);  // copy is newer than the runner
assert.equal(scorePair({ ...og(), _runner: run }, OG, now).ok, true);
assert.equal(scorePair({ ...og({ marketCap: 120_000 }), _runner: run }, OG, now).ok, false);  // not cheap vs runner anymore
assert.equal(scorePair({ ...og({ priceChange: { h1: 15, m5: -12 } }), _runner: run }, OG, now).ok, false); // being dumped
assert.equal(scorePair({ ...og({ liquidity: { usd: 1_000 } }), _runner: run }, OG, now).ok, false);
console.log('og tests pass');
