import assert from 'node:assert/strict';
import { rssTitles, trendKeywords, headlineKeywords, addKeywords, matchToken, norm } from './news.mjs';
import { NEWS, DEFAULTS, scorePair } from './strategy.mjs';

const xml = `<rss><channel><title>Daily Search Trends</title>
<item><title>keira knightley</title><ht:news_item><ht:news_item_title>Keira Knightley wins award</ht:news_item_title></ht:news_item></item>
<item><title><![CDATA[Punch the monkey, who won hearts for bonding with cuddly toy, dies in Japan - The Guardian]]></title></item>
</channel></rss>`;
const t = rssTitles(xml);
assert.equal(t.length, 3);
assert.deepEqual(trendKeywords('keira knightley'), ['keiraknightley', 'keira', 'knightley']);
const h = headlineKeywords('Punch the monkey, who won hearts for bonding with cuddly toy, dies in Japan - The Guardian');
assert.ok(h.includes('punch') && h.includes('japan') && !h.includes('guardian') && !h.includes('dies'));
assert.ok(!headlineKeywords('Trump Administration Escalates Pressure on Cuba - NYT').includes('trump'));

const now = Date.now(), store = {};
addKeywords(store, h, 'news', 'Punch the monkey…', now - 30 * 60e3);
addKeywords(store, trendKeywords('keira knightley'), 'trends', 'keira knightley', now - 60e3);
assert.equal(matchToken(store, 'Punch', 'PUNCH', now).key, 'punch');
assert.equal(matchToken(store, 'Keira Coin', 'KEIRA', now).key, 'keira');
assert.equal(matchToken(store, 'Random Dog', 'RDOG', now), null);
assert.equal(matchToken(store, 'Punch', 'PUNCH', now + 13 * 3600e3), null);   // story too old
assert.equal(norm('Pünch!'), 'punch');

// NEWS strategy: needs a trend match and a young token
const pair = (o = {}) => ({ chainId: 'solana', baseToken: { address: 'A', symbol: 'PUNCH' }, priceUsd: '1', marketCap: 60_000,
  liquidity: { usd: 15_000 }, pairCreatedAt: now - 2 * 3600e3, volume: { h1: 40_000, m5: 3_000 },
  txns: { h1: { buys: 300, sells: 150 }, m5: { buys: 30, sells: 20 } }, priceChange: { h1: 20, m5: 3 }, ...o });
assert.equal(scorePair({ ...pair(), _news: { key: 'punch' } }, NEWS, now).ok, true);
assert.equal(scorePair(pair(), NEWS, now).ok, false);                                       // no story
assert.equal(scorePair({ ...pair({ pairCreatedAt: now - 48 * 3600e3 }), _news: { key: 'punch' } }, NEWS, now).ok, false); // old token
// Momentum no longer chases +105%
assert.equal(scorePair(pair({ priceChange: { h1: 105, m5: 17 } }), DEFAULTS, now).ok, false);
console.log('all news tests pass');

// many PUNCH copies: buy only the one with the most 24h volume
import { pickLeader } from './news.mjs';
const mk = (addr, vol, liq, created, sym = 'PUNCH', chainId = 'solana') => ({ chainId, baseToken: { address: addr, symbol: sym, name: sym },
  volume: { h24: vol }, liquidity: { usd: liq }, pairCreatedAt: created });
const L = pickLeader([mk('copy1', 20_000, 12_000, 3), mk('og', 900_000, 40_000, 1), mk('copy2', 5_000, 50_000, 2),
  mk('dust', 9_999_999, 500, 0), mk('eth', 9_999_999, 99_000, 0, 'PUNCH', 'ethereum'), mk('other', 1e7, 99_000, 0, 'DOGE')], 'punch');
assert.equal(L.leader.baseToken.address, 'og'); assert.equal(L.rivals, 3);
assert.equal(pickLeader([], 'punch').leader, null);
console.log('leader tests pass');
