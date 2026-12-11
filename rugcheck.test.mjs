import assert from 'node:assert/strict';
import { evaluate } from './rugcheck.mjs';

const clean = {
  token: { supply: 1e15, decimals: 6 }, mintAuthority: null, freezeAuthority: null, rugged: false,
  graphInsidersDetected: 0, insiderNetworks: [], creatorBalance: 0, totalHolders: 900,
  knownAccounts: { POOL: { type: 'AMM' } },
  topHolders: [{ owner: 'POOL', pct: 20 }, ...Array.from({ length: 10 }, (_, i) => ({ owner: 'w' + i, pct: 2 }))],
  markets: [{ lp: { lpLockedPct: 100 } }], risks: [],
};
assert.deepEqual(evaluate(clean), { ok: true, reasons: [] });

// TESLA case: RugCheck saw 419 linked insiders and a 380-wallet network
const tesla = { ...clean, graphInsidersDetected: 419, insiderNetworks: [{ size: 380, tokenAmount: 1.549e15 }] };
const t = evaluate(tesla);
assert.equal(t.ok, false); assert.ok(t.reasons.some(r => r.includes('419')));

assert.equal(evaluate({ ...clean, mintAuthority: 'X' }).ok, false);
assert.equal(evaluate({ ...clean, topHolders: [{ owner: 'a', pct: 15 }] }).ok, false);
assert.equal(evaluate({ ...clean, creatorBalance: 0.08e15 }).ok, false);
assert.equal(evaluate({ ...clean, markets: [{ lp: { lpLockedPct: 20 } }] }).ok, false);
assert.equal(evaluate({ ...clean, totalHolders: 40 }).ok, false);
assert.equal(evaluate({ ...clean, risks: [{ name: 'Low Liquidity', level: 'danger' }] }).ok, true);
assert.equal(evaluate({ ...clean, risks: [{ name: 'Single holder ownership', level: 'danger' }] }).ok, false);
assert.equal(evaluate(null).ok, false);
console.log('all rugcheck tests pass');
