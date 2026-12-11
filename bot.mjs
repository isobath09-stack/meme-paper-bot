// Memecoin signal bot for Telegram, PAPER TRADING ONLY: it never touches a wallet.
// Data: DexScreener public API (no key). Telegram: Bot API via fetch. No npm packages needed (Node 20+).
//
//   TELEGRAM_TOKEN=123:abc node bot.mjs
//
// Then send /start to your bot. Only the first chat that sends /start can use it.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { DEFAULTS, STRATS, scorePair, openPosition, step, stats, isRunner, pickOG } from './strategy.mjs';
import { check as rugCheck } from './rugcheck.mjs';
import { snapshot, update as follow, analyze, backtest, prune, summarize } from './learn.mjs';
import { dirname, join } from 'node:path';
import { refresh as refreshNews, matchToken, pickLeader } from './news.mjs';

const TOKEN = process.env.TELEGRAM_TOKEN;
if (!TOKEN) { console.error('Set TELEGRAM_TOKEN (from @BotFather)'); process.exit(1); }
const FILE = process.env.STATE_FILE || (existsSync('/data') ? '/data/state.json' : './state.json');  // Railway volume at /data keeps results across deploys
const EVERY = Number(process.env.SCAN_MS) || 60_000;
const WATCH = Number(process.env.WATCH_MS) || 2_000;    // open positions are re-priced every 2 s (DexScreener itself updates every few seconds)
const DS = 'https://api.dexscreener.com';
const TG = `https://api.telegram.org/bot${TOKEN}`;

const S = existsSync(FILE) ? JSON.parse(readFileSync(FILE, 'utf8')) : {};
S.owner ??= process.env.TELEGRAM_CHAT ? Number(process.env.TELEGRAM_CHAT) : null;
S.cfg = { ...DEFAULTS, ...(S.cfg || {}) };
S.positions ??= []; S.seen ??= {}; S.blocked ??= 0; S.kw ??= {}; S.newsTaken ??= {}; S.paused ??= false; S.offset ??= 0; S.prices ??= {};
const cfgFor = st => ({ ...STRATS[st], size: S.cfg.size, chains: S.cfg.chains, maxOpen: S.cfg.maxOpen });
// only these strategies open trades (11 Dec: Dip only). The others stay defined for /learn backtests.
const ACTIVE = (process.env.STRATS || 'E').split(',').map(x => x.trim().toUpperCase());
const tag = st => (st === 'B' ? '⚡ Early' : st === 'C' ? '📰 News' : st === 'D' ? '📉 Dip' : st === 'E' ? '🧬 OG' : '📈 Momentum');
const save = () => writeFileSync(FILE, JSON.stringify(S));
const CFILE = process.env.CANDS_FILE || join(dirname(FILE), 'cands.json');
const C = existsSync(CFILE) ? JSON.parse(readFileSync(CFILE, 'utf8')) : {};
const saveC = () => writeFileSync(CFILE, JSON.stringify(C));
const log = (...a) => console.log(new Date().toISOString(), ...a);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const usd = v => (v < 0 ? '-$' : '$') + Math.abs(v).toFixed(2);
const k = v => (v >= 1e6 ? (v / 1e6).toFixed(2) + 'M' : (v / 1e3).toFixed(1) + 'K');
const esc = s => String(s ?? '').replace(/[<>&]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c]));

async function get(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(15000) });
  if (r.status === 429) { log('rate limited by DexScreener, waiting'); await sleep(30000); return []; }
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return r.json();
}
async function tg(method, body) {
  const r = await fetch(`${TG}/${method}`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body), signal: AbortSignal.timeout(method === 'getUpdates' ? 40000 : 15000) });
  const j = await r.json();
  if (!j.ok) throw new Error(j.description);
  return j.result;
}
// Telegram sometimes drops a connection: retry 3 times so no trade message is lost
const say = async text => {
  if (!S.owner) return;
  for (let i = 0; i < 4; i++) {
    try { return await tg('sendMessage', { chat_id: S.owner, text, parse_mode: 'HTML', disable_web_page_preview: true }); }
    catch (e) { if (i === 3) log('send failed after retries:', e.message); else await sleep(2000 * (i + 1)); }
  }
};

// best (deepest) pair per token, for a list of addresses on one chain
async function pairsFor(chain, addrs) {
  const out = new Map();
  for (let i = 0; i < addrs.length; i += 30) {
    const list = await get(`${DS}/tokens/v1/${chain}/${addrs.slice(i, i + 30).join(',')}`);
    for (const p of Array.isArray(list) ? list : []) {
      const a = p.baseToken?.address; if (!a) continue;
      if (!out.has(a) || (p.liquidity?.usd || 0) > (out.get(a).liquidity?.usd || 0)) out.set(a, p);
    }
  }
  return out;
}

const leaderCache = new Map();
async function newsLeader(key, chain) {
  const hit = leaderCache.get(key);
  if (hit && Date.now() - hit.at < 5 * 60e3) return hit.res;
  const j = await get(`${DS}/latest/dex/search?q=${encodeURIComponent(key)}`).catch(() => ({}));
  const res = pickLeader(j?.pairs || [], key, chain, S.cfg.minLiq);
  leaderCache.set(key, { at: Date.now(), res });
  return res;
}

async function manage() {
  const open = S.positions.filter(p => !p.closed);
  const byChain = new Map();
  for (const p of open) { if (!byChain.has(p.chain)) byChain.set(p.chain, new Set()); byChain.get(p.chain).add(p.token); }
  for (const [chain, set] of byChain) {
    const pairs = await pairsFor(chain, [...set]);
    for (const pos of open.filter(p => p.chain === chain)) {
      const price = Number(pairs.get(pos.token)?.priceUsd);
      if (!(price > 0)) continue;
      S.prices[pos.id] = price;
      for (const e of step(pos, price, cfgFor(pos.strat || 'A'))) {
        const who = `${tag(pos.strat || 'A')} <b>${esc(e.symbol)}</b>`;
        if (e.type === 'closed') say(`🏁 ${who} closed · result ${usd(e.pnl)}`);
        else say({ tp1: '💰 TP1', trail: '📉 Trailing stop', stop: '🛑 Stop loss', timeout: '⏱ Time limit' }[e.type] +
          ` ${who} · sold ${usd(e.usd)} at ${e.gainPct >= 0 ? '+' : ''}${e.gainPct.toFixed(0)}%`);
      }
    }
  }
}

async function tryOpen(st, chain, addr, p, nm, rivals = 0) {
  const cfg = cfgFor(st), key = `${st}:${chain}:${addr}`, ck = `${chain}:${addr}`;
  S.seen[key] = Date.now();
  const rc = chain === 'solana' ? await rugCheck(addr) : { ok: false, reasons: ['anti-rug only works on Solana'] };
  if (C[ck] && C[ck].rug == null) C[ck].rug = !rc.ok;
  if (!rc.ok) { S.blocked++; log('blocked', st, p.baseToken.symbol, rc.reasons.join('; ')); return; }
  if (S.positions.filter(x => !x.closed && (x.strat || 'A') === st).length >= cfg.maxOpen) return;
  S.positions.push(openPosition(p, cfg, Date.now(), st));
  if (st === 'C') S.newsTaken[nm.key] = Date.now();
  const t = p.txns.h1;
  say(`🟢 ${tag(st)} <b>${esc(p.baseToken.symbol)}</b> · anti-rug ✅ · paper buy ${usd(cfg.size)}\n` +
    `MC $${k(p.marketCap ?? p.fdv)} · liq $${k(p.liquidity.usd)} · vol 1h $${k(p.volume.h1)}\n` +
    `5m ${p.priceChange.m5 >= 0 ? '+' : ''}${p.priceChange.m5}% · 1h ${p.priceChange.h1 >= 0 ? '+' : ''}${p.priceChange.h1}% · buys/sells 1h ${t.buys}/${t.sells}\n` +
    (st === 'C' && nm ? `Trend: "${esc(nm.label)}" (${nm.src === 'trends' ? 'Google Trends' : nm.src === 'cg' ? 'CoinGecko' : 'Google News'}, ${Math.round((Date.now() - nm.first) / 60000)} min ago)\n` +
      (rivals > 1 ? `Leader among ${rivals} tokens with this name (most traded in 24 h)\n` : '') : '') +
    (st === 'E' && p._runner ? `OG of <b>${esc(p._runner.baseToken.symbol)}</b> (runner MC $${k(p._runner.marketCap ?? p._runner.fdv)}, +${Math.round(Math.max(p._runner.priceChange?.h24 || 0, p._runner.priceChange?.h6 || 0))}%) · this one is ${Math.round((p._runner.pairCreatedAt - p._born) / 86400e3 * 10) / 10} d older · ${p._copies} copies\n` : '') +
    (st === 'D' ? `Dip: ${p.priceChange.h24}% in 24 h, bouncing now · vol 24h $${k(p.volume.h24)} · age ${Math.round((Date.now() - p.pairCreatedAt) / 86400e3)} d\n` : '') +
    `Plan: half at +${cfg.tp1}%, then trail ${cfg.trailPct}% · stop -${cfg.stopPct}%\n${p.url}`);
}

// 📉 Dip: every 5 minutes look again at coins seen more than a day ago (and the top boosted ones)
// 🧬 OG: a coin is running -> search its name, find the oldest original, buy it if still cheap
const ogSearch = new Map();
async function ogCheck(chain, runner) {
  if (S.paused || !isRunner(runner, cfgFor('E'))) return;
  const name = String(runner.baseToken.symbol).toLowerCase();
  S.ogTaken = S.ogTaken || {};
  if (Date.now() - (S.ogTaken[name] || 0) < 24 * 3600e3) return;
  const hit = ogSearch.get(name);
  if (hit && Date.now() - hit < 10 * 60e3) return;
  ogSearch.set(name, Date.now());
  const j = await get(`${DS}/latest/dex/search?q=${encodeURIComponent(runner.baseToken.symbol)}`).catch(() => ({}));
  const found = pickOG(j?.pairs || [], runner, cfgFor('E'));
  if (!found) { log('og: no older original for', runner.baseToken.symbol); return; }
  const og = (await pairsFor(chain, [found.og.baseToken.address])).get(found.og.baseToken.address) || found.og;
  Object.assign(og, { _runner: runner, _born: found.born, _copies: found.copies });
  const addr = og.baseToken.address, key = `E:${chain}:${addr}`;
  if (S.seen[key] || S.positions.some(x => x.id === key)) return;
  const r = scorePair(og, cfgFor('E'));
  if (!r.ok) { log('og: original of', runner.baseToken.symbol, 'not a buy:', Object.entries(r.checks).filter(([, v]) => !v).map(([x]) => x).join(',')); return; }
  S.ogTaken[name] = Date.now();
  await tryOpen('E', chain, addr, og, null);
}
async function ogScan() {
  if (S.paused || !ACTIVE.includes('E')) return;
  const recent = Object.values(C).filter(c => c.chain && Date.now() - (c.t0 || 0) < 48 * 3600e3);
  const top = await get(`${DS}/token-boosts/top/v1`).catch(() => []);
  const byChain = new Map();
  const add = (chain, a) => { if (!S.cfg.chains.includes(chain)) return; if (!byChain.has(chain)) byChain.set(chain, new Set()); byChain.get(chain).add(a); };
  for (const c of recent) add(c.chain, c.addr);
  for (const t of top || []) if (t.tokenAddress) add(t.chainId, t.tokenAddress);
  for (const [chain, set] of byChain) {
    const pairs = await pairsFor(chain, [...set].slice(0, 900));
    for (const [, p] of pairs) await ogCheck(chain, p);
  }
  save();
}

async function dipScan() {
  if (S.paused || !ACTIVE.includes('D')) return;
  const old = Object.values(C).filter(c => c.chain && Date.now() - (c.pair.pairCreatedAt || c.t0) > 24 * 3600e3);
  const top = await get(`${DS}/token-boosts/top/v1`).catch(() => []);
  const byChain = new Map();
  const add = (chain, a) => { if (!S.cfg.chains.includes(chain)) return; if (!byChain.has(chain)) byChain.set(chain, new Set()); byChain.get(chain).add(a); };
  for (const c of old) add(c.chain, c.addr);
  for (const t of top || []) if (t.tokenAddress) add(t.chainId, t.tokenAddress);
  for (const [chain, set] of byChain) {
    const pairs = await pairsFor(chain, [...set].slice(0, 900));
    for (const [addr, p] of pairs) {
      const key = `D:${chain}:${addr}`;
      if (S.seen[key] || S.positions.some(x => x.id === key)) continue;
      if (!scorePair(p, cfgFor('D')).ok) continue;
      await tryOpen('D', chain, addr, p, null);
    }
  }
  save();
}

async function scan() {
  const [profiles, boosts] = await Promise.all([
    get(`${DS}/token-profiles/latest/v1`).catch(() => []),
    get(`${DS}/token-boosts/latest/v1`).catch(() => []),
  ]);
  const fresh = new Map(); // chain -> Set(address)
  for (const t of [...(profiles || []), ...(boosts || [])]) {
    if (!S.cfg.chains.includes(t.chainId) || !t.tokenAddress) continue;
    if (!fresh.has(t.chainId)) fresh.set(t.chainId, new Set());
    fresh.get(t.chainId).add(t.tokenAddress);
  }
  if (S.paused) return;
  for (const [chain, set] of fresh) {
    const pairs = await pairsFor(chain, [...set]);
    for (const [addr, p] of pairs) {
      const ck = `${chain}:${addr}`;
      const nm = matchToken(S.kw, p.baseToken?.name, p.baseToken?.symbol);
      p._news = nm;
      if (!C[ck] && Number(p.priceUsd) > 0) { C[ck] = snapshot(p); C[ck].news = nm ? nm.key : null; }
      if (ACTIVE.includes('E')) await ogCheck(chain, p);
      for (const st of Object.keys(STRATS).filter(x => !STRATS[x].dip && !STRATS[x].og && ACTIVE.includes(x))) {
        const cfg = cfgFor(st), key = `${st}:${chain}:${addr}`;
        if (S.seen[key] || S.positions.some(x => x.id === key)) continue;
        const r = scorePair(p, cfg);
        if (!r.ok) continue;
        let rivals = 0;
        if (st === 'C') {
          // one trade per story, and only in the leading token of that name
          if (Date.now() - (S.newsTaken[nm.key] || 0) < 12 * 3600e3) continue;
          const L = await newsLeader(nm.key, chain);
          if (!L.leader || L.leader.baseToken.address !== addr) { log('news: not the leader', p.baseToken.symbol, 'for', nm.key); continue; }
          rivals = L.rivals;
        }
        await tryOpen(st, chain, addr, p, nm, rivals);
      }
    }
  }
  for (const [id, t] of Object.entries(S.seen)) if (Date.now() - t > 3 * 86400e3) delete S.seen[id];
  for (const [k2, t] of Object.entries(S.newsTaken)) if (Date.now() - t > 2 * 86400e3) delete S.newsTaken[k2];
  save();
}

async function track() {
  const open = Object.entries(C).filter(([, c]) => !c.outcome);
  const byChain = new Map();
  for (const [, c] of open) { if (!byChain.has(c.chain)) byChain.set(c.chain, []); byChain.get(c.chain).push(c); }
  for (const [chain, list] of byChain) {
    const pairs = await pairsFor(chain, list.map(c => c.addr));
    for (const c of list) follow(c, Number(pairs.get(c.addr)?.priceUsd));
  }
  prune(C); saveC();
}

const pct = v => `${v >= 0 ? '+' : ''}${v.toFixed(1)}%`;
const fmt = v => (Math.abs(v) >= 1000 ? k(v) : Math.abs(v) >= 10 ? v.toFixed(0) : v.toFixed(2));
function learnReport() {
  const a = analyze(C, S.cfg.feePct);
  const total = Object.keys(C).length, finished = a.all.n;
  if (finished < 30) return `🧠 <b>Learning</b>\nTokens recorded: ${total} · finished: ${finished}\nNeed at least 30 finished (6 h each) for a first analysis.`;
  const lines = [`🧠 <b>Learning</b> · ${finished} tokens followed for 6 h (${total} recorded)`,
    `Every token: +50% first ${a.all.winPct.toFixed(0)}% · -30% first ${a.all.lossPct.toFixed(0)}% · avg ${pct(a.all.evPct)}`, ''];
  for (const st of Object.keys(STRATS)) {
    const b = backtest(C, cfgFor(st));
    lines.push(`${tag(st)} filters would have taken ${b.n}: win ${b.winPct.toFixed(0)}% · loss ${b.lossPct.toFixed(0)}% · avg ${pct(b.evPct)} per trade`);
  }
  const fin = Object.values(C).filter(c => c.outcome && c.rug !== true);
  const withN = summarize(fin.filter(c => c.news)), without = summarize(fin.filter(c => !c.news));
  lines.push(`📰 Named after a trend: ${withN.n} tokens · +50% first ${withN.winPct.toFixed(0)}% · avg ${pct(withN.evPct)} | others: ${pct(without.evPct)}`);
  lines.push('', '<b>What predicts a pump</b> (low / mid / high third, avg result per trade):');
  const scored = a.rows.map(r => ({ r, spread: Math.max(...r.groups.map(g => g.evPct)) - Math.min(...r.groups.map(g => g.evPct)) }))
    .sort((x, y) => y.spread - x.spread);
  for (const { r } of scored) {
    lines.push(`• ${r.name}: ` + r.groups.map(g => `${fmt(g.from)}–${fmt(g.to)} ${pct(g.evPct)}`).join(' | '));
  }
  return lines.join('\n');
}

function report() {
  const lines = Object.keys(STRATS).filter(st => ACTIVE.includes(st) || S.positions.some(p => (p.strat || 'A') === st && !p.closed)).map(st => {
    const ps = S.positions.filter(p => (p.strat || 'A') === st), x = stats(ps, S.prices);
    return `${tag(st)}: ${x.trades} trades · wins ${x.wins} (${(x.winRate * 100).toFixed(0)}%) · ${usd(x.pnl)}` +
      (x.open ? ` · ${x.open} open (${usd(x.openPnl)})` : '');
  });
  return `📊 <b>Paper results</b>\n${lines.join('\n')}\nBlocked by anti-rug: ${S.blocked}\n` +
    `Size per trade ${usd(S.cfg.size)} · fees ${S.cfg.feePct}% per side counted`;
}

async function onMessage(m) {
  const chat = m.chat?.id, text = (m.text || '').trim();
  if (!S.owner && text.startsWith('/start')) { S.owner = chat; save(); }
  if (chat !== S.owner) return;
  const [cmd, ...args] = text.split(/\s+/);
  if (cmd === '/start' || cmd === '/help') return say(
    `🤖 <b>Memecoin paper bot</b> (no real money)\nPaper-trades one strategy: 🧬 OG. When a new coin pumps on a story, it finds the ORIGINAL older coin with the same name and buys it while it's still cheap. Tight stop -15%, half out at +30%.\n\n` +
    `/pnl results · /learn what the data says · /trends what's hot · /open open positions · /pause · /resume\n/size 50 · /chains solana,base · /reset (clear results)`);
  if (cmd === '/pnl') return say(report());
  if (cmd === '/learn') return say(learnReport());
  if (cmd === '/trends') {
    const fresh = Object.entries(S.kw).filter(([, v]) => Date.now() - v.first < 12 * 3600e3)
      .sort((a, b) => (b[1].src === 'trends') - (a[1].src === 'trends') || b[1].first - a[1].first).slice(0, 25);
    return say(fresh.length ? `🔥 <b>Trending now</b> (the bot looks for tokens with these names)\n` +
      fresh.map(([k, v]) => `• ${esc(k)} — ${v.src === 'trends' ? 'Trends' : v.src === 'cg' ? 'CoinGecko' : 'News'}`).join('\n') : 'No trends loaded yet.');
  }
  if (cmd === '/open') {
    const o = S.positions.filter(p => !p.closed);
    return say(o.length ? o.map(p => { const px = S.prices[p.id] ?? p.entry, g = (px / p.entry - 1) * 100;
      return `• <b>${esc(p.symbol)}</b> ${g >= 0 ? '+' : ''}${g.toFixed(0)}%${p.tp1Done ? ' (TP1 done)' : ''}\n${p.url}`; }).join('\n') : 'No open positions.');
  }
  if (cmd === '/pause') { S.paused = true; save(); return say('⏸ No new entries. Open positions are still managed.'); }
  if (cmd === '/resume') { S.paused = false; save(); return say('▶️ Scanning again.'); }
  if (cmd === '/size' && Number(args[0]) > 0) { S.cfg.size = Number(args[0]); save(); return say(`Size per trade: ${usd(S.cfg.size)}`); }
  if (cmd === '/chains' && args[0]) { S.cfg.chains = args[0].split(',').map(s => s.trim().toLowerCase()); save(); return say(`Chains: ${S.cfg.chains.join(', ')}`); }
  if (cmd === '/reset') { S.positions = []; S.prices = {}; save(); return say('Results cleared.'); }
}

async function telegramLoop() {
  for (;;) {
    try {
      const ups = await tg('getUpdates', { offset: S.offset, timeout: 30, allowed_updates: ['message'] });
      for (const u of ups) { S.offset = u.update_id + 1; if (u.message) await onMessage(u.message); }
      if (ups.length) save();
    } catch (e) { log('telegram:', e.message); await sleep(5000); }
  }
}
async function watchLoop() {
  for (;;) {
    if (S.owner) { try { await manage(); save(); } catch (e) { log('watch:', e.message); } }
    await sleep(WATCH);
  }
}
async function dipLoop() {
  await sleep(Number(process.env.DIP_DELAY_MS) || 30_000);
  for (;;) {
    if (S.owner) { try { await dipScan(); } catch (e) { log('dip:', e.message); } try { await ogScan(); } catch (e) { log('og:', e.message); } }
    await sleep(S.owner ? Number(process.env.DIP_EVERY_MS) || 2 * 60_000 : 2000);
  }
}
async function newsLoop() {
  for (;;) {
    try { const n = await refreshNews(S.kw); log('trends refreshed,', n, 'keywords,', Object.keys(S.kw).length, 'stored'); save(); }
    catch (e) { log('news:', e.message); }
    await sleep(10 * 60_000);
  }
}
async function trackLoop() {
  for (;;) {
    if (S.owner) {
      try { await track(); } catch (e) { log('track:', e.message); }
      if (Date.now() - (S.lastLearn || 0) > 24 * 3600e3) { S.lastLearn = Date.now(); save(); if (Object.keys(C).length > 30) say(learnReport()); }
    }
    await sleep(60_000);
  }
}
async function scanLoop() {
  for (;;) {
    if (S.owner) { try { await scan(); saveC(); } catch (e) { log('scan:', e.message); } }
    await sleep(S.owner ? EVERY : 2000);
  }
}
log('bot started; chains', S.cfg.chains.join(','), S.owner ? `owner ${S.owner}` : 'waiting for /start');
telegramLoop(); scanLoop(); watchLoop(); trackLoop(); newsLoop(); dipLoop();
