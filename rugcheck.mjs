// Anti-rug filter using RugCheck (free public API, Solana only).
// evaluate() is pure and tested; check() fetches and caches.

export const RUG = {
  maxInsiders: 20,         // wallets RugCheck links together by transfers (TESLA had 419)
  maxNetworkPct: 10,       // % of supply held by one linked wallet network
  maxTop10Pct: 30,         // % held by the 10 biggest real holders (pools/lockers excluded)
  maxOneHolderPct: 10,     // % held by a single real holder
  maxCreatorPct: 5,        // % still held by the creator
  minLpLockedPct: 90,      // LP locked or burned
  minHolders: 100,
};

const SKIP_TYPES = new Set(['AMM', 'LOCKER', 'BURN', 'PUMP', 'PUMP_AMM', 'RAYDIUM', 'METEORA', 'ORCA']);

// Returns { ok, reasons[] } for a full RugCheck report.
export function evaluate(r, cfg = RUG) {
  const reasons = [];
  if (!r || typeof r !== 'object') return { ok: false, reasons: ['no report'] };
  const dec = Number(r.token?.decimals ?? 6), supply = Number(r.token?.supply ?? 0) / 10 ** dec;
  const pct = raw => (supply > 0 ? (Number(raw) / 10 ** dec / supply) * 100 : 0);

  if (r.rugged) reasons.push('already rugged');
  if (r.mintAuthority) reasons.push('dev can mint new tokens');
  if (r.freezeAuthority) reasons.push('dev can freeze wallets');
  if (Number(r.graphInsidersDetected) > cfg.maxInsiders) reasons.push(`${r.graphInsidersDetected} linked insider wallets`);
  const bigNet = Math.max(0, ...(r.insiderNetworks || []).map(n => pct(n.tokenAmount)));
  if (bigNet > cfg.maxNetworkPct) reasons.push(`one wallet network holds ${bigNet.toFixed(0)}%`);

  const known = r.knownAccounts || {};
  const real = (r.topHolders || []).filter(h => !SKIP_TYPES.has(known[h.owner]?.type) && !SKIP_TYPES.has(known[h.address]?.type));
  const top10 = real.slice(0, 10).reduce((a, h) => a + Number(h.pct || 0), 0);
  const top1 = Number(real[0]?.pct || 0);
  if (top10 > cfg.maxTop10Pct) reasons.push(`top 10 holders own ${top10.toFixed(0)}%`);
  if (top1 > cfg.maxOneHolderPct) reasons.push(`one wallet owns ${top1.toFixed(0)}%`);
  if (real.some(h => h.insider)) reasons.push('insiders among top holders');

  const creatorPct = pct(r.creatorBalance || 0);
  if (creatorPct > cfg.maxCreatorPct) reasons.push(`creator still holds ${creatorPct.toFixed(0)}%`);

  const lp = Math.max(0, ...(r.markets || []).map(m => Number(m.lp?.lpLockedPct ?? 0)));
  if ((r.markets || []).length && lp < cfg.minLpLockedPct) reasons.push(`only ${lp.toFixed(0)}% of liquidity locked`);
  if (Number(r.totalHolders || 0) < cfg.minHolders) reasons.push(`only ${r.totalHolders || 0} holders`);

  for (const k of r.risks || []) if (k.level === 'danger' && !/low liquidity/i.test(k.name)) reasons.push(k.name);
  return { ok: reasons.length === 0, reasons };
}

const cache = new Map();
export async function check(mint, cfg = RUG) {
  const hit = cache.get(mint);
  if (hit && Date.now() - hit.at < 10 * 60e3) return hit.res;
  let res;
  try {
    const r = await fetch(`https://api.rugcheck.xyz/v1/tokens/${mint}/report`, { signal: AbortSignal.timeout(15000) });
    res = r.ok ? evaluate(await r.json(), cfg) : { ok: false, reasons: [`rugcheck ${r.status}`] };
  } catch (e) { res = { ok: false, reasons: ['rugcheck unreachable'] }; }  // no report = no trade
  cache.set(mint, { at: Date.now(), res });
  return res;
}
