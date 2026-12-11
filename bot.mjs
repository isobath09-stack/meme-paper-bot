// Memecoin signal bot for Telegram, PAPER TRADING ONLY: it never touches a wallet.
// Data: DexScreener public API (no key). Telegram: Bot API via fetch. No npm packages needed (Node 20+).
//
//   TELEGRAM_TOKEN=123:abc node bot.mjs
//
// Then send /start to your bot. Only the first chat that sends /start can use it.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { DEFAULTS, scorePair, openPosition, step, stats } from './strategy.mjs';
import { check as rugCheck } from './rugcheck.mjs';

const TOKEN = process.env.TELEGRAM_TOKEN;
if (!TOKEN) { console.error('Set TELEGRAM_TOKEN (from @BotFather)'); process.exit(1); }
const FILE = process.env.STATE_FILE || './state.json';
const EVERY = Number(process.env.SCAN_MS) || 60_000;
const DS = 'https://api.dexscreener.com';
const TG = `https://api.telegram.org/bot${TOKEN}`;

const S = existsSync(FILE) ? JSON.parse(readFileSync(FILE, 'utf8')) : {};
S.owner ??= process.env.TELEGRAM_CHAT ? Number(process.env.TELEGRAM_CHAT) : null;
S.cfg = { ...DEFAULTS, ...(S.cfg || {}) };
S.positions ??= []; S.seen ??= {}; S.blocked ??= 0; S.paused ??= false; S.offset ??= 0; S.prices ??= {};
const save = () => writeFileSync(FILE, JSON.stringify(S));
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
const say = text => S.owner && tg('sendMessage', { chat_id: S.owner, text, parse_mode: 'HTML', disable_web_page_preview: true })
  .catch(e => log('send failed:', e.message));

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

async function scan() {
  const cfg = S.cfg;
  const [profiles, boosts] = await Promise.all([
    get(`${DS}/token-profiles/latest/v1`).catch(() => []),
    get(`${DS}/token-boosts/latest/v1`).catch(() => []),
  ]);
  const fresh = new Map(); // chain -> Set(address)
  for (const t of [...(profiles || []), ...(boosts || [])]) {
    if (!cfg.chains.includes(t.chainId) || !t.tokenAddress) continue;
    if (!fresh.has(t.chainId)) fresh.set(t.chainId, new Set());
    fresh.get(t.chainId).add(t.tokenAddress);
  }
  const open = S.positions.filter(p => !p.closed);
  for (const p of open) { if (!fresh.has(p.chain)) fresh.set(p.chain, new Set()); fresh.get(p.chain).add(p.token); }

  for (const [chain, set] of fresh) {
    const pairs = await pairsFor(chain, [...set]);
    // 1) manage open positions
    for (const pos of open.filter(p => p.chain === chain)) {
      const pr = pairs.get(pos.token); const price = Number(pr?.priceUsd);
      if (!(price > 0)) continue;
      S.prices[pos.id] = price;
      for (const e of step(pos, price, cfg)) {
        if (e.type === 'closed') say(`🏁 <b>${esc(e.symbol)}</b> closed · result ${usd(e.pnl)}`);
        else say({ tp1: '💰 TP1', trail: '📉 Trailing stop', stop: '🛑 Stop loss', timeout: '⏱ Time limit' }[e.type] +
          ` <b>${esc(e.symbol)}</b> · sold ${usd(e.usd)} at ${e.gainPct >= 0 ? '+' : ''}${e.gainPct.toFixed(0)}%`);
      }
    }
    // 2) new signals
    if (S.paused) continue;
    for (const [addr, p] of pairs) {
      const id = `${chain}:${addr}`;
      if (S.seen[id] || S.positions.some(x => x.id === id)) continue;
      const r = scorePair(p, cfg);
      if (!r.ok) continue;
      S.seen[id] = Date.now();
      const rc = chain === 'solana' ? await rugCheck(addr) : { ok: false, reasons: ['anti-rug only works on Solana'] };
      if (!rc.ok) { S.blocked++; log('blocked', p.baseToken.symbol, rc.reasons.join('; ')); continue; }
      if (S.positions.filter(x => !x.closed).length >= cfg.maxOpen) { say(`👀 Signal skipped (max ${cfg.maxOpen} open): <b>${esc(p.baseToken.symbol)}</b>`); continue; }
      const pos = openPosition(p, cfg); S.positions.push(pos);
      const t = p.txns.h1;
      say(`🟢 <b>${esc(p.baseToken.symbol)}</b> · score ${r.score}/8 · anti-rug ✅ · paper buy ${usd(cfg.size)}\n` +
        `MC $${k(p.marketCap ?? p.fdv)} · liq $${k(p.liquidity.usd)} · vol 1h $${k(p.volume.h1)}\n` +
        `1h ${p.priceChange.h1 >= 0 ? '+' : ''}${p.priceChange.h1}% · buys/sells 1h ${t.buys}/${t.sells}\n` +
        `Plan: half at +${cfg.tp1}%, then trail ${cfg.trailPct}% · stop -${cfg.stopPct}%\n${p.url}`);
    }
  }
  // forget old "seen" entries after 3 days
  for (const [id, t] of Object.entries(S.seen)) if (Date.now() - t > 3 * 86400e3) delete S.seen[id];
  save();
}

function report() {
  const st = stats(S.positions, S.prices);
  return `📊 <b>Paper results</b>\nClosed trades: ${st.trades} · wins ${st.wins} (${(st.winRate * 100).toFixed(0)}%)\n` +
    `Realized: ${usd(st.pnl)}\nOpen: ${st.open} · open P/L ${usd(st.openPnl)}\n` +
    `Blocked by anti-rug: ${S.blocked}\n` +
    `Size per trade ${usd(S.cfg.size)} · fees ${S.cfg.feePct}% per side counted`;
}

async function onMessage(m) {
  const chat = m.chat?.id, text = (m.text || '').trim();
  if (!S.owner && text.startsWith('/start')) { S.owner = chat; save(); }
  if (chat !== S.owner) return;
  const [cmd, ...args] = text.split(/\s+/);
  if (cmd === '/start' || cmd === '/help') return say(
    `🤖 <b>Memecoin paper bot</b> (no real money)\nScans new DexScreener tokens every minute and paper-trades the strong ones.\n\n` +
    `/pnl results · /open open positions · /pause · /resume\n/size 50 · /chains solana,base · /reset (clear results)`);
  if (cmd === '/pnl') return say(report());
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
async function scanLoop() {
  for (;;) {
    if (S.owner) { try { await scan(); } catch (e) { log('scan:', e.message); } }
    await sleep(S.owner ? EVERY : 2000);
  }
}
log('bot started; chains', S.cfg.chains.join(','), S.owner ? `owner ${S.owner}` : 'waiting for /start');
telegramLoop(); scanLoop();
