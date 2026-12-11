// Strategy rules: pure functions, no network. Tested in strategy.test.mjs.
// Based on what the research says actually separates winners from losers:
//  - enter only tokens with real liquidity and organic buying (not one wallet pumping)
//  - never chase a token that already ran too far
//  - decide the exit BEFORE entering: take half at +100%, trail the rest, hard stop at -30%
//  - small fixed size per trade, limited number of open positions

export const DEFAULTS = {
  chains: ['solana'],
  minMcap: 20_000, maxMcap: 300_000,
  minLiq: 10_000, minLiqToMcap: 0.08,
  minAgeMin: 15, maxAgeH: 120,          // 15 minutes to 5 days
  minVolH1: 20_000,
  minBuysH1: 60, minBuySellRatio: 1.3,
  minChangeH1: 5, maxChangeH1: 90,      // moving up, but not already a vertical pump (11 Dec: every entry above +100% in 1h lost)
  minChangeM5: -10,
  minScore: 6,                          // out of 8 checks
  size: 100,                            // paper USD per trade
  maxOpen: 5,
  feePct: 2,                            // slippage+fees per side, in %
  tp1: 100, tp1SellPct: 50,             // at +100% sell half (you have your money back)
  trailPct: 30,                         // after TP1: sell the rest if it drops 30% from the top
  stopPct: 30,                          // before TP1: hard stop at -30%
  maxHoldH: 24,
};

// Second strategy, run side by side in paper: enter EARLY (price barely moved, buying accelerating now)
export const EARLY = {
  ...DEFAULTS,
  minChangeH1: 0, maxChangeH1: 40,      // not already pumped
  early: true, minChangeM5: 1, maxChangeM5: 15,
  accel: 1.5,                           // 5-min volume x12 at least 1.5x the hourly volume = speeding up
  minBuySellM5: 1.2, minBuysM5: 15,
  tp1: 60, tp1SellPct: 50, trailPct: 25, stopPct: 25,
};
// Third strategy: the token is named after something trending RIGHT NOW (Google Trends, Google News, CoinGecko)
// and is young. The story is the edge; the usual safety rules still apply.
export const NEWS = {
  ...DEFAULTS,
  news: true, maxNewsAgeH: 24,
  minChangeH1: -10, maxChangeH1: 120, minScore: 5,
  tp1: 100, tp1SellPct: 50, trailPct: 30, stopPct: 30,
};
// Fourth strategy: buy the dip. Only coins that already proved themselves (older than 1 day, real volume,
// deep liquidity), that fell 60%+ in 24 h but did NOT die, and are starting to bounce right now.
export const DIP = {
  ...DEFAULTS,
  dip: true,
  minAgeH: 24, minLiqDip: 20_000, minMcapDip: 100_000, maxMcapDip: 50_000_000, minVol24: 100_000,
  dropFrom: -60, dropTo: -90,           // down 60%..90% in 24 h (more than -90% = probably dead)
  bounceH1Min: 0, bounceH1Max: 30, bounceM5Min: 0, minBuysH1Dip: 50,
  tp1: 40, tp1SellPct: 50, trailPct: 20, stopPct: 25, maxHoldH: 48,
};
export const STRATS = { A: { name: 'Momentum', ...DEFAULTS }, B: { name: 'Early', ...EARLY }, C: { name: 'News', ...NEWS }, D: { name: 'Dip', ...DIP } };

export function scoreDip(p, cfg = DIP, now = Date.now()) {
  const mcap = n(p.marketCap ?? p.fdv), liq = n(p.liquidity?.usd), ageH = p.pairCreatedAt ? (now - p.pairCreatedAt) / 3600e3 : NaN;
  const ch24 = n(p.priceChange?.h24), ch1 = n(p.priceChange?.h1), ch5 = n(p.priceChange?.m5);
  const b = n(p.txns?.h1?.buys), s = n(p.txns?.h1?.sells);
  const checks = {
    proven: ageH >= cfg.minAgeH,
    deepLiquidity: liq >= cfg.minLiqDip && liq / mcap >= 0.05,
    size: mcap >= cfg.minMcapDip && mcap <= cfg.maxMcapDip,
    realVolume: n(p.volume?.h24) >= cfg.minVol24,
    dipped60: ch24 <= cfg.dropFrom && ch24 >= cfg.dropTo,
    bouncing: ch1 >= cfg.bounceH1Min && ch1 <= cfg.bounceH1Max && ch5 >= cfg.bounceM5Min,
    buyersBack: b >= cfg.minBuysH1Dip && b >= s,
  };
  const ok = Object.values(checks).every(Boolean);
  return { score: Object.values(checks).filter(Boolean).length, max: 7, checks, ok };
}

const n = v => (v == null || v === '' ? NaN : Number(v));

// Returns { score, max, checks, ok } for one DexScreener pair object.
export function scorePair(p, cfg = DEFAULTS, now = Date.now()) {
  if (cfg.dip) return scoreDip(p, cfg, now);
  const mcap = n(p.marketCap ?? p.fdv), liq = n(p.liquidity?.usd);
  const ageMin = p.pairCreatedAt ? (now - p.pairCreatedAt) / 60000 : NaN;
  const b = n(p.txns?.h1?.buys), s = n(p.txns?.h1?.sells);
  const ch1 = n(p.priceChange?.h1), ch5 = n(p.priceChange?.m5), vol = n(p.volume?.h1);
  const checks = {
    mcap: mcap >= cfg.minMcap && mcap <= cfg.maxMcap,
    liquidity: liq >= cfg.minLiq && liq / mcap >= cfg.minLiqToMcap,
    age: ageMin >= cfg.minAgeMin && ageMin <= cfg.maxAgeH * 60,
    volume: vol >= cfg.minVolH1,
    buyers: b >= cfg.minBuysH1,
    buyPressure: b >= cfg.minBuySellRatio * Math.max(s, 1),
    trend: ch1 >= cfg.minChangeH1 && ch1 <= cfg.maxChangeH1,
    notDumping: !(ch5 < cfg.minChangeM5),
  };
  // hard rules, whatever the score: real liquidity, right size, going UP (not pumped, not dumping), buyers > sellers
  let hard = checks.liquidity && checks.mcap && checks.trend && checks.notDumping && checks.buyPressure;
  if (cfg.news) {
    checks.onTrend = !!p._news;
    checks.youngForStory = ageMin <= cfg.maxNewsAgeH * 60;
    hard = hard && checks.onTrend && checks.youngForStory;
  }
  if (cfg.early) {
    const v5 = n(p.volume?.m5), b5 = n(p.txns?.m5?.buys), s5 = n(p.txns?.m5?.sells);
    checks.accelerating = v5 * 12 >= cfg.accel * vol;
    checks.buyingNow = b5 >= cfg.minBuysM5 && b5 >= cfg.minBuySellM5 * Math.max(s5, 1);
    checks.startingUp = ch5 >= cfg.minChangeM5 && ch5 <= cfg.maxChangeM5;
    hard = hard && checks.accelerating && checks.buyingNow && checks.startingUp;
  }
  const score = Object.values(checks).filter(Boolean).length, max = Object.keys(checks).length;
  return { score, max, checks, ok: hard && score >= cfg.minScore + (max - 8) };
}

export function openPosition(p, cfg = DEFAULTS, now = Date.now(), strat = 'A') {
  const price = n(p.priceUsd);
  const entry = price * (1 + cfg.feePct / 100);
  return {
    strat, id: `${strat}:${p.chainId}:${p.baseToken.address}`, chain: p.chainId, token: p.baseToken.address,
    symbol: p.baseToken.symbol, url: p.url, openedAt: now,
    entry, peak: price, qty: cfg.size / entry, cost: cfg.size, realized: 0, tp1Done: false, closed: false,
  };
}

// Applies the exit rules to one open position at the current price. Returns the events that happened.
export function step(pos, price, cfg = DEFAULTS, now = Date.now()) {
  const ev = [];
  if (pos.closed || !(price > 0)) return ev;
  pos.peak = Math.max(pos.peak, price);
  const sellAt = px => px * (1 - cfg.feePct / 100);
  const gainPct = (price / pos.entry - 1) * 100;
  const sell = (qty, why) => {
    const usd = qty * sellAt(price);
    pos.qty -= qty; pos.realized += usd;
    ev.push({ type: why, symbol: pos.symbol, price, usd, gainPct });
    if (pos.qty <= 1e-12) { pos.qty = 0; pos.closed = true; pos.closedAt = now; ev.push({ type: 'closed', symbol: pos.symbol, pnl: pos.realized - pos.cost }); }
  };
  if (!pos.tp1Done && gainPct >= cfg.tp1) { pos.tp1Done = true; sell(pos.qty * cfg.tp1SellPct / 100, 'tp1'); }
  if (pos.closed) return ev;
  if (pos.tp1Done) { if (price <= pos.peak * (1 - cfg.trailPct / 100)) sell(pos.qty, 'trail'); }
  else if (gainPct <= -cfg.stopPct) sell(pos.qty, 'stop');
  if (!pos.closed && now - pos.openedAt >= cfg.maxHoldH * 3600e3) sell(pos.qty, 'timeout');
  return ev;
}

export function stats(positions, prices = {}) {
  const closed = positions.filter(p => p.closed), open = positions.filter(p => !p.closed);
  const pnl = closed.reduce((a, p) => a + p.realized - p.cost, 0);
  const wins = closed.filter(p => p.realized > p.cost).length;
  const openValue = open.reduce((a, p) => a + p.realized + p.qty * (prices[p.id] ?? p.entry) - p.cost, 0);
  return { trades: closed.length, wins, winRate: closed.length ? wins / closed.length : 0, pnl, open: open.length, openPnl: openValue };
}
