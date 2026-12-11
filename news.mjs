// What the world is talking about right now: Google Trends (US, GB), Google News top stories, CoinGecko trending.
// Each word or name seen there becomes a keyword with the time it was first seen. A token whose name or
// symbol matches a fresh keyword is a "narrative" token: memecoins are often launched minutes after a story breaks.

const STOP = new Set(`with from that this have will what when where which their there about after before into over under
than then they them were been being also just more most very only some such your yours ours here news says said live
week today year years first last new news update updates video watch amid says report reports could would should
against between during under while among because people world state states city police court house home time
dies dead death killed kill attack vote votes bill plan plans case game games team teams season show shows star
stars film films music trump biden market markets stock stocks price prices president minister government`.split(/\s+/));

export const norm = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]/g, '');

// <title> and Google Trends news titles from an RSS document
export function rssTitles(xml) {
  const out = [];
  for (const m of String(xml).matchAll(/<(title|ht:news_item_title)>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/\1>/g)) {
    const t = m[2].replace(/&amp;/g, '&').replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"').trim();
    if (t && !/^(daily search trends|top stories|google news)/i.test(t)) out.push({ kind: m[1] === 'title' ? 'title' : 'news', text: t });
  }
  return out;
}

// keywords from a Google Trends query ("keira knightley" -> keiraknightley, keira, knightley)
export function trendKeywords(q) {
  const words = q.split(/\s+/).map(norm).filter(w => w.length >= 4 && !STOP.has(w));
  const all = norm(q);
  return [...new Set([...(all.length >= 4 ? [all] : []), ...words])];
}

// keywords from a headline: names and capitalised words, not the outlet after " - "
export function headlineKeywords(h) {
  const text = h.replace(/\s+-\s+[^-]+$/, '');
  const out = new Set();
  const words = text.split(/[\s,:;!?"'’“”()]+/).filter(Boolean);
  words.forEach(w => {
    const n = norm(w);
    if (n.length < 4 || STOP.has(n)) return;
    const cap = /^[A-Z][a-z]/.test(w) || /^[A-Z0-9]{4,}$/.test(w);
    if (cap) out.add(n);
  });
  return [...out];
}

// keyword store: { key: { first, last, src, label } }
export function addKeywords(store, keys, src, label, now = Date.now()) {
  for (const k of keys) {
    if (!store[k]) store[k] = { first: now, last: now, src, label };
    else { store[k].last = now; if (src === 'trends') store[k].src = 'trends'; }
  }
}
export function pruneKeywords(store, now = Date.now(), maxAgeMs = 36 * 3600e3) {
  for (const [k, v] of Object.entries(store)) if (now - v.last > maxAgeMs) delete store[k];
}

// does a token match a fresh keyword? returns the keyword entry or null
export function matchToken(store, name, symbol, now = Date.now(), freshMs = 12 * 3600e3) {
  const sym = norm(symbol), full = norm(name);
  const parts = String(name || '').split(/[\s_\-.]+/).map(norm).filter(w => w.length >= 4);
  const cands = [sym, full, ...parts].filter(x => x && x.length >= 4);
  let best = null;
  for (const c of cands) {
    const e = store[c];
    if (e && now - e.first <= freshMs && (!best || e.src === 'trends')) best = { key: c, ...e };
  }
  return best;
}

const FEEDS = [
  ['trends', 'https://trends.google.com/trending/rss?geo=US'],
  ['trends', 'https://trends.google.com/trending/rss?geo=GB'],
  ['news', 'https://news.google.com/rss?hl=en-US&gl=US&ceid=US:en'],
];

export async function refresh(store, now = Date.now()) {
  let n = 0;
  for (const [src, url] of FEEDS) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(15000), headers: { 'user-agent': 'Mozilla/5.0' } });
      if (!r.ok) continue;
      for (const it of rssTitles(await r.text())) {
        const keys = src === 'trends' && it.kind === 'title' ? trendKeywords(it.text) : headlineKeywords(it.text);
        addKeywords(store, keys, src === 'trends' && it.kind === 'title' ? 'trends' : 'news', it.text.slice(0, 80), now);
        n += keys.length;
      }
    } catch { /* one feed down is fine */ }
  }
  try {
    const r = await fetch('https://api.coingecko.com/api/v3/search/trending', { signal: AbortSignal.timeout(15000) });
    if (r.ok) {
      const j = await r.json();
      for (const c of j.coins || []) {
        const keys = [norm(c.item?.symbol), ...trendKeywords(c.item?.name || '')].filter(k => k.length >= 4);
        addKeywords(store, keys, 'cg', `CoinGecko trending: ${c.item?.name}`, now); n += keys.length;
      }
    }
  } catch { /* ignore */ }
  pruneKeywords(store, now);
  return n;
}
