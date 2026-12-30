// Guandan engine — server-side only, rule preset: Anhui competition (v1.0).
// Rules source: ~/workspace/user/files/upload.md (掼蛋游戏规则 v1.0).
// 108 cards (2 decks), 27 each; first round level 2, red-heart level card is
// the wild (逢人配). 10 hand types, no 三带一 / 四带二 / 连炸. A can be 1,
// QKA23 illegal. Level cards join sequences only at their own rank.
// Pressure chain: 四大天王 > 6+ bomb > straight flush > 5 bomb > 4 bomb >
// normal types (same type only). Wild may not be led alone (except when it
// is the only card left), may not be a tribute card, may not form 四大天王.
// AI never leads a wild alone and never breaks a bomb to make a single.
// Single shared level for both sides (spec 7.2: next round uses the winning
// side's level); levels.us / levels.them are both that level.
const crypto = require('crypto');

const LEVEL_SEQ = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14];
const TYPE_LABEL = {
  single: '单张', pair: '对子', triple: '三同张', triple_pair: '三带对',
  straight: '顺子', triple_pair_seq: '三连对', triple_seq: '三同连张',
  straight_flush: '同花顺', bomb: '炸弹', four_kings: '四大天王',
};
const TYPE_PRIORITY = { four_kings: 10, bomb: 9, straight_flush: 8, straight: 7, triple_seq: 6, triple_pair_seq: 5, triple_pair: 4, triple: 3, pair: 2, single: 1 };
const TURN_TIMEOUT_MS = 30000;
const AI_NAMES = ['老陈', '小刘', '阿芳']; // seat1 下家, seat2 对家, seat3 上家

function uid(p) { return p + '-' + crypto.randomBytes(6).toString('hex'); }
function rankWeight(rank, level) {
  if (rank === 16) return 100;
  if (rank === 15) return 90;
  if (rank === level) return 80;
  return rank;
}
function isWild(card, level) { return card.suit === 'H' && card.rank === level; }
function suitOrder(s) { return { S: 4, H: 3, C: 2, D: 1, J: 0 }[s] || 0; }

function buildDeck() {
  const cards = [];
  for (let d = 0; d < 2; d++) {
    for (const s of ['S', 'H', 'C', 'D']) for (let r = 2; r <= 14; r++) cards.push({ id: `c${d}${s}${r}`, suit: s, rank: r });
    cards.push({ id: `c${d}J15`, suit: 'J', rank: 15 });
    cards.push({ id: `c${d}J16`, suit: 'J', rank: 16 });
  }
  for (let i = cards.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1));[cards[i], cards[j]] = [cards[j], cards[i]]; }
  return cards;
}
function tierOf(h) {
  if (h.type === 'four_kings') return 6;
  if (h.type === 'bomb' && h.count >= 6) return 5;
  if (h.type === 'straight_flush') return 4;
  if (h.type === 'bomb' && h.count === 5) return 3;
  if (h.type === 'bomb' && h.count === 4) return 2;
  return 1;
}
function canBeat(a, b, level) {
  const ta = tierOf(a), tb = tierOf(b);
  if (ta > tb) return true;
  if (ta < tb) return false;
  if (ta === 1) return a.type === b.type && a.count === b.count && rankWeight(a.effRank, level) > rankWeight(b.effRank, level);
  if (a.type === 'bomb') return a.count > b.count || (a.count === b.count && rankWeight(a.effRank, level) > rankWeight(b.effRank, level));
  if (a.type === 'straight_flush') return rankWeight(a.effRank, level) > rankWeight(b.effRank, level);
  return false; // four_kings cannot be beaten
}

// Consecutive-rank windows. A as 1 is allowed only at the low end.
function windows(n, size) {
  // returns arrays of ranks of length `size` ending at high rank `n` (or A-low)
  const out = [];
  for (let hi = size; hi <= 14; hi++) { const w = []; for (let r = hi - size + 1; r <= hi; r++) w.push(r); out.push({ ranks: w, effRank: hi }); }
  if (size === 5) out.push({ ranks: [14, 2, 3, 4, 5], effRank: 5 });
  if (size === 3) out.push({ ranks: [14, 2, 3], effRank: 3 });
  if (size === 2) out.push({ ranks: [14, 2], effRank: 2 });
  return out;
}

// Try to classify one concrete rank multiset (wilds already substituted).
// ranks: numeric ranks; suits: suits (null = wild-substituted, any suit).
// Returns interpretation or null.
function classifyRanks(ranks, suits, level) {
  const n = ranks.length;
  const sorted = [...ranks].sort((a, b) => a - b);
  const counts = {};
  for (const r of sorted) counts[r] = (counts[r] || 0) + 1;
  const groups = Object.entries(counts).map(([r, c]) => ({ rank: +r, count: c })).sort((a, b) => b.count - a.count || b.rank - a.rank);
  const isFlush = suits.every(s => s === null || s === suits.find(x => x !== null)) && suits.some(s => s !== null);
  const consec = (arr) => {
    const s = [...arr].sort((a, b) => a - b);
    if (s.join(',') === '2,3,4,5,14') return 5; // A-low
    for (let i = 1; i < s.length; i++) if (s[i] !== s[i - 1] + 1) return 0;
    return s[s.length - 1];
  };
  if (n === 4 && counts[16] === 2 && counts[15] === 2) return { type: 'four_kings', effRank: 16, count: 4 };
  if (n >= 4 && n <= 8 && groups.length === 1) return { type: 'bomb', effRank: groups[0].rank, count: n };
  if (n === 5) {
    const hi = consec(sorted);
    if (hi && isFlush) return { type: 'straight_flush', effRank: hi, count: 5, suit: suits.find(s => s !== null) };
    if (hi) return { type: 'straight', effRank: hi, count: 5 };
    if (groups.length === 2 && groups[0].count === 3 && groups[1].count === 2) return { type: 'triple_pair', effRank: groups[0].rank, count: 5 };
  }
  if (n === 6) {
    if (groups.length === 2 && groups[0].count === 3 && groups[1].count === 3) {
      const hi = consec([groups[0].rank, groups[1].rank]);
      if (hi) return { type: 'triple_seq', effRank: hi, count: 6 };
    }
    if (groups.length === 3 && groups.every(g => g.count === 2)) {
      const hi = consec(groups.map(g => g.rank));
      if (hi) return { type: 'triple_pair_seq', effRank: hi, count: 6 };
    }
  }
  if (n === 3 && groups.length === 1) return { type: 'triple', effRank: groups[0].rank, count: 3 };
  if (n === 2 && groups.length === 1) return { type: 'pair', effRank: groups[0].rank, count: 2 };
  if (n === 1) return { type: 'single', effRank: sorted[0], count: 1 };
  return null;
}

// All legal interpretations of a set of physical cards (wild enumeration).
function parseHand(cards, level) {
  const wilds = cards.filter(c => isWild(c, level));
  const others = cards.filter(c => !isWild(c, level));
  const results = [];
  const seen = new Set();
  const assignments = [];
  const targets = [];
  for (let r = 2; r <= 14; r++) targets.push(r);
  const gen = (i, acc) => {
    if (i === wilds.length) { assignments.push([...acc]); return; }
    for (const t of targets) { acc.push(t); gen(i + 1, acc); acc.pop(); }
  };
  gen(0, []);
  for (const asg of assignments) {
    const ranks = others.map(c => c.rank).concat(asg);
    const suits = others.map(c => c.suit).concat(asg.map(() => null));
    const cls = classifyRanks(ranks, suits, level);
    if (!cls) continue;
    // Wild may not form four_kings.
    if (cls.type === 'four_kings' && wilds.length) continue;
    const wildTargets = {};
    wilds.forEach((w, i) => { wildTargets[w.id] = asg[i]; });
    const key = cls.type + '|' + cls.effRank + '|' + cls.count + '|' + (cls.suit || '');
    if (seen.has(key)) continue;
    seen.add(key);
    results.push({ ...cls, wildUsed: wilds.length, wildTargets, suit: cls.suit || null });
  }
  // Best-first: higher tier, then higher effective rank, then fewer wilds.
  results.sort((a, b) => (tierOf(b) - tierOf(a)) || (rankWeight(b.effRank, level) - rankWeight(a.effRank, level)) || (a.wildUsed - b.wildUsed));
  return results;
}

// ---- canForm: can `hand` form this type at this effective rank? ----
// Returns {cards, wildUsed, wildTargets} or null. Prefers no-wild solutions.
function takeRanks(hand, level, need) {
  // need: array of ranks. Returns picked cards or null.
  const pool = hand.filter(c => !isWild(c, level));
  const wilds = hand.filter(c => isWild(c, level));
  const picked = [];
  const used = new Set();
  let wi = 0;
  const wildTargets = {};
  for (const r of need) {
    const idx = pool.findIndex(c => !used.has(c.id) && c.rank === r);
    if (idx >= 0) { used.add(pool[idx].id); picked.push(pool[idx]); continue; }
    if (wi < wilds.length) { const w = wilds[wi++]; picked.push(w); wildTargets[w.id] = r; continue; }
    return null;
  }
  return { cards: picked, wildUsed: wi, wildTargets };
}
function canForm(hand, level, type, effRank, count) {
  const counts = {};
  for (const c of hand) if (!isWild(c, level)) counts[c.rank] = (counts[c.rank] || 0) + 1;
  const wilds = hand.filter(c => isWild(c, level)).length;
  const mk = (res, extra) => res ? { ...res, type, effRank, count: res.cards.length, ...extra } : null;
  if (type === 'single') return mk(takeRanks(hand, level, [effRank]));
  if (type === 'pair') return mk(takeRanks(hand, level, [effRank, effRank]));
  if (type === 'triple') return mk(takeRanks(hand, level, [effRank, effRank, effRank]));
  if (type === 'bomb') {
    const need = Array(count).fill(effRank);
    return mk(takeRanks(hand, level, need));
  }
  if (type === 'four_kings') {
    const big = hand.filter(c => c.rank === 16), small = hand.filter(c => c.rank === 15);
    if (big.length >= 2 && small.length >= 2) return { type, effRank: 16, count: 4, cards: [...big.slice(0, 2), ...small.slice(0, 2)], wildUsed: 0, wildTargets: {} };
    return null;
  }
  if (type === 'triple_pair') {
    const t = takeRanks(hand, level, [effRank, effRank, effRank]);
    if (!t) return null;
    const rest = hand.filter(c => !t.cards.includes(c));
    // smallest available pair in the rest (prefer a real pair, else wild-assisted)
    const rc = {};
    for (const c of rest) if (!isWild(c, level)) rc[c.rank] = (rc[c.rank] || 0) + 1;
    const pairRanks = Object.keys(rc).map(Number).filter(r => r !== effRank).sort((a, b) => rankWeight(a, level) - rankWeight(b, level));
    for (const pr of pairRanks) {
      const p = takeRanks(rest, level, [pr, pr]);
      if (p) return { type, effRank, count: 5, cards: [...t.cards, ...p.cards], wildUsed: t.wildUsed + p.wildUsed, wildTargets: { ...t.wildTargets, ...p.wildTargets } };
    }
    return null;
  }
  if (type === 'straight' || type === 'straight_flush') {
    const win = windows(0, 5).find(w => w.effRank === effRank);
    if (!win) return null;
    if (type === 'straight') return mk(takeRanks(hand, level, win.ranks));
    for (const s of ['S', 'H', 'C', 'D']) {
      const need = win.ranks.map(r => ({ rank: r, suit: s }));
      const pool = hand.filter(c => !isWild(c, level));
      const picked = []; const used = new Set(); let wi = 0; const wildTargets = {};
      const wildList = hand.filter(c => isWild(c, level));
      let ok = true;
      for (const nr of need) {
        const idx = pool.findIndex(c => !used.has(c.id) && c.rank === nr.rank && c.suit === nr.suit);
        if (idx >= 0) { used.add(pool[idx].id); picked.push(pool[idx]); continue; }
        if (wi < wildList.length) { const w = wildList[wi++]; picked.push(w); wildTargets[w.id] = nr.rank; continue; }
        ok = false; break;
      }
      if (ok) return { type, effRank, count: 5, suit: s, cards: picked, wildUsed: wi, wildTargets };
    }
    return null;
  }
  if (type === 'triple_pair_seq') {
    const win = windows(0, 3).find(w => w.effRank === effRank);
    if (!win) return null;
    return mk(takeRanks(hand, level, win.ranks.flatMap(r => [r, r])));
  }
  if (type === 'triple_seq') {
    const win = windows(0, 2).find(w => w.effRank === effRank);
    if (!win) return null;
    return mk(takeRanks(hand, level, win.ranks.flatMap(r => [r, r, r])));
  }
  return null;
}

// ---- AI ----
function chooseAiMove(hand, level, current) {
  const counts = {};
  for (const c of hand) if (!isWild(c, level)) counts[c.rank] = (counts[c.rank] || 0) + 1;
  if (!current) {
    // Lead with the smallest single. Never lead a wild alone (unless it is
    // the only card left), never break a bomb to make a single.
    const singleRanks = Object.keys(counts).map(Number).filter(r => counts[r] === 1).sort((a, b) => rankWeight(a, level) - rankWeight(b, level));
    for (const r of singleRanks) {
      const f = canForm(hand, level, 'single', r, 1);
      if (f) return { ...f, type: 'single', effRank: r, count: 1 };
    }
    if (hand.length === 1 && isWild(hand[0], level)) return { type: 'single', effRank: level, count: 1, cards: [hand[0]], wildUsed: 1, wildTargets: {} };
    const pairRanks = Object.keys(counts).map(Number).filter(r => counts[r] === 2).sort((a, b) => rankWeight(a, level) - rankWeight(b, level));
    for (const r of pairRanks) { const f = canForm(hand, level, 'pair', r, 2); if (f) return f; }
    const tripleRanks = Object.keys(counts).map(Number).filter(r => counts[r] === 3).sort((a, b) => rankWeight(a, level) - rankWeight(b, level));
    for (const r of tripleRanks) { const f = canForm(hand, level, 'triple', r, 3); if (f) return f; }
    for (let e = 5; e <= 14; e++) { const f = canForm(hand, level, 'straight', e, 5); if (f) return f; }
    for (let r = 2; r <= 14; r++) for (const n of [4, 5, 6, 7, 8]) { const f = canForm(hand, level, 'bomb', r, n); if (f) return f; }
    return { type: 'single', effRank: hand[0].rank, count: 1, cards: [hand[0]], wildUsed: 0, wildTargets: {} };
  }
  // Follow: smallest legal hand that beats, preferring no-wild.
  const cands = [];
  const push = (f) => { if (f && canBeat(f, current, level)) cands.push(f); };
  const cur = current;
  for (let r = 2; r <= 16; r++) {
    if (rankWeight(r, level) <= rankWeight(cur.effRank, level)) continue;
    if (cur.type === 'single') push(canForm(hand, level, 'single', r, 1));
    if (cur.type === 'pair') push(canForm(hand, level, 'pair', r, 2));
    if (cur.type === 'triple') push(canForm(hand, level, 'triple', r, 3));
    if (cur.type === 'triple_pair') push(canForm(hand, level, 'triple_pair', r, 5));
    if (cur.type === 'straight') push(canForm(hand, level, 'straight', r, 5));
    if (cur.type === 'triple_pair_seq') push(canForm(hand, level, 'triple_pair_seq', r, 6));
    if (cur.type === 'triple_seq') push(canForm(hand, level, 'triple_seq', r, 6));
    if (cur.type === 'bomb') { for (const n of [4, 5, 6, 7, 8]) push(canForm(hand, level, 'bomb', r, n)); }
  }
  if (cur.type === 'straight') for (let r = 5; r <= 14; r++) push(canForm(hand, level, 'straight_flush', r, 5));
  if (cur.type !== 'straight_flush' && cur.type !== 'bomb' && cur.type !== 'four_kings') {
    for (let r = 5; r <= 14; r++) push(canForm(hand, level, 'straight_flush', r, 5));
  }
  for (let r = 2; r <= 14; r++) for (const n of [4, 5, 6, 7, 8]) push(canForm(hand, level, 'bomb', r, n));
  push(canForm(hand, level, 'four_kings', 16, 4));
  // AI never singles a wild to beat a single.
  const filtered = cands.filter(f => !(f.type === 'single' && f.cards.some(c => isWild(c, level))));
  if (!filtered.length) return null;
  filtered.sort((a, b) => (a.wildUsed - b.wildUsed) || (tierOf(a) - tierOf(b)) || (rankWeight(a.effRank, level) - rankWeight(b.effRank, level)) || (a.count - b.count));
  return filtered[0];
}

// ---- Table lifecycle ----
function newTable(creatorId) {
  const deck = buildDeck();
  const hands = [[], [], [], []];
  deck.forEach((c, i) => hands[i % 4].push(c));
  const t = {
    id: uid('gd'), creator_id: creatorId, status: 'playing', round: 1, level: 2,
    over_a_fails: 0, wins: { us: 0, them: 0 },
    seats: [
      { seat: 0, name: '我', user_id: creatorId, ai: false },
      { seat: 1, name: AI_NAMES[0], user_id: null, ai: true },
      { seat: 2, name: AI_NAMES[1], user_id: null, ai: true },
      { seat: 3, name: AI_NAMES[2], user_id: null, ai: true },
    ],
    hands, current: 0, deadline: Date.now() + TURN_TIMEOUT_MS,
    circle: { plays: [], lastSeat: null, passes: 0 },
    ranks: [], reported: [false, false, false, false],
    tribute: null, prevRanks: null, winner: null, created_at: Date.now(),
  };
  return t;
}
function sideOf(seat) { return seat % 2 === 0 ? 'us' : 'them'; }
function nextUnfinished(t, from) {
  for (let i = 1; i <= 4; i++) { const s = (from + i) % 4; if (!t.ranks.includes(s)) return s; }
  return null;
}
function setTurn(t, seat) {
  t.current = seat;
  t.deadline = t.seats[seat].ai ? null : Date.now() + TURN_TIMEOUT_MS;
}
function applyPlay(t, seat, cards, interp) {
  t.hands[seat] = t.hands[seat].filter(c => !cards.some(p => p.id === c.id));
  t.circle.plays.push({ seat, cards: cards.map(c => ({ id: c.id, suit: c.suit, rank: c.rank })), type: interp.type, type_label: TYPE_LABEL[interp.type], effRank: interp.effRank, wildTargets: interp.wildTargets || {} });
  t.circle.lastSeat = seat;
  t.circle.passes = 0;
  if (t.hands[seat].length <= 10 && !t.reported[seat]) t.reported[seat] = true;
  if (t.hands[seat].length === 0) {
    t.ranks.push(seat);
    if (t.ranks.length === 3) {
      const last = [0, 1, 2, 3].find(s => !t.ranks.includes(s));
      t.ranks.push(last);
      endRound(t);
      return;
    }
  }
  const nxt = nextUnfinished(t, seat);
  if (nxt !== null) setTurn(t, nxt);
}
function applyPass(t, seat) {
  t.circle.passes++;
  const active = [0, 1, 2, 3].filter(s => !t.ranks.includes(s));
  const others = active.length - (t.circle.lastSeat !== null && !t.ranks.includes(t.circle.lastSeat) ? 1 : 0);
  if (t.circle.passes >= Math.max(others, 1)) {
    // Circle ends. Leader: last player, or (接风) their partner if the last
    // player finished as head/second.
    let leader;
    const last = t.circle.lastSeat;
    if (last !== null && t.ranks.includes(last) && t.ranks.indexOf(last) < 2) {
      const partner = (last + 2) % 4;
      leader = !t.ranks.includes(partner) ? partner : nextUnfinished(t, partner);
    } else if (last !== null && !t.ranks.includes(last)) {
      leader = last;
    } else {
      leader = nextUnfinished(t, last !== null ? last : seat);
    }
    t.circle = { plays: [], lastSeat: null, passes: 0 };
    if (leader !== null && t.status === 'playing') setTurn(t, leader);
    return;
  }
  const nxt = nextUnfinished(t, seat);
  if (nxt !== null) setTurn(t, nxt);
}
function maxCard(hand, level) {
  const pool = hand.filter(c => !isWild(c, level));
  return pool.sort((a, b) => (rankWeight(b.rank, level) - rankWeight(a.rank, level)) || (suitOrder(b.suit) - suitOrder(a.suit)))[0] || null;
}
function pickReturn(hand, level) {
  const small = hand.filter(c => c.rank <= 10);
  if (small.length) return small.sort((a, b) => rankWeight(b.rank, level) - rankWeight(a.rank, level))[0];
  return hand.slice().sort((a, b) => rankWeight(a.rank, level) - rankWeight(b.rank, level))[0] || null;
}
function swapCards(t, fromSeat, toSeat, card) {
  t.hands[fromSeat] = t.hands[fromSeat].filter(c => c.id !== card.id);
  t.hands[toSeat].push(card);
}
function doTribute(t, prevRanks) {
  const head = prevRanks[0], second = prevRanks[1], last = prevRanks[3];
  const doubleDown = sideOf(head) === sideOf(second);
  const losing = doubleDown ? [prevRanks[2], prevRanks[3]] : [last];
  const bigJokers = (seat) => t.hands[seat].filter(c => c.rank === 16).length;
  const anti = doubleDown ? (bigJokers(losing[0]) + bigJokers(losing[1]) >= 2) : (bigJokers(last) === 2);
  if (anti) {
    t.tribute = { kind: doubleDown ? 'anti-double' : 'anti-single', anti: true, tributes: [], returns: [], leader: head };
    setTurn(t, head);
    return;
  }
  if (!doubleDown) {
    const card = maxCard(t.hands[last], t.level);
    const ret = pickReturn(t.hands[head], t.level);
    if (card) swapCards(t, last, head, card);
    if (ret) swapCards(t, head, last, ret);
    t.tribute = { kind: 'single', anti: false, tributes: [{ from: last, to: head, card }], returns: [{ from: head, to: last, card: ret }], leader: last };
    setTurn(t, last);
    return;
  }
  // Double tribute: head takes the bigger tribute, second takes the smaller.
  const c0 = maxCard(t.hands[losing[0]], t.level);
  const c1 = maxCard(t.hands[losing[1]], t.level);
  const ordered = [{ seat: losing[0], card: c0 }, { seat: losing[1], card: c1 }]
    .sort((a, b) => (rankWeight(b.card.rank, t.level) - rankWeight(a.card.rank, t.level)) || (suitOrder(b.card.suit) - suitOrder(a.card.suit)));
  const big = ordered[0], small = ordered[1];
  const retHead = pickReturn(t.hands[head], t.level);
  const retSecond = pickReturn(t.hands[second], t.level);
  if (big.card) swapCards(t, big.seat, head, big.card);
  if (small.card) swapCards(t, small.seat, second, small.card);
  if (retHead) swapCards(t, head, big.seat, retHead);
  if (retSecond) swapCards(t, second, small.seat, retSecond);
  t.tribute = {
    kind: 'double', anti: false,
    tributes: [{ from: big.seat, to: head, card: big.card }, { from: small.seat, to: second, card: small.card }],
    returns: [{ from: head, to: big.seat, card: retHead }, { from: second, to: small.seat, card: retSecond }],
    leader: big.seat,
  };
  setTurn(t, big.seat);
}
function endRound(t) {
  const head = t.ranks[0];
  const partner = (head + 2) % 4;
  const partnerRank = t.ranks.indexOf(partner) + 1;
  const headSide = sideOf(head);
  const step = partnerRank === 2 ? 3 : partnerRank === 3 ? 2 : 1;
  t.wins[headSide]++;
  if (t.level === 14) {
    if (partnerRank !== 4) { t.status = 'finished'; t.winner = headSide; t.current = null; t.deadline = null; return; }
    t.over_a_fails++;
    if (t.over_a_fails >= 2) { t.level = 2; t.over_a_fails = 0; }
    // else: no upgrade, keep playing A.
  } else {
    const idx = LEVEL_SEQ.indexOf(t.level);
    t.level = LEVEL_SEQ[Math.min(idx + step, LEVEL_SEQ.length - 1)];
    t.over_a_fails = 0;
  }
  startNextRound(t);
}
function startNextRound(t) {
  const prevRanks = [...t.ranks];
  t.round++;
  const deck = buildDeck();
  t.hands = [[], [], [], []];
  deck.forEach((c, i) => t.hands[i % 4].push(c));
  t.ranks = [];
  t.reported = [false, false, false, false];
  t.circle = { plays: [], lastSeat: null, passes: 0 };
  t.prevRanks = prevRanks;
  doTribute(t, prevRanks);
}
function advanceAI(t) {
  let guard = 0;
  while (t.status === 'playing' && t.current !== null && t.seats[t.current].ai && guard++ < 500) {
    const seat = t.current;
    const hand = t.hands[seat];
    const current = t.circle.plays.length ? t.circle.plays[t.circle.plays.length - 1] : null;
    const curInterp = current ? { type: current.type, effRank: current.effRank, count: current.cards.length, suit: current.suit || null } : null;
    const move = chooseAiMove(hand, t.level, curInterp);
    if (!move) { applyPass(t, seat); continue; }
    const interp = { type: move.type, effRank: move.effRank, count: move.cards.length, wildTargets: move.wildTargets || {} };
    applyPlay(t, seat, move.cards, interp);
  }
}
function checkTimeout(t, now = Date.now()) {
  if (t.status !== 'playing' || t.current === null) return false;
  if (t.seats[t.current].ai) return false;
  if (!t.deadline || now <= t.deadline) return false;
  const seat = t.current;
  const hand = t.hands[seat];
  const current = t.circle.plays.length ? t.circle.plays[t.circle.plays.length - 1] : null;
  if (!current) {
    const move = chooseAiMove(hand, t.level, null);
    if (move) applyPlay(t, seat, move.cards, { type: move.type, effRank: move.effRank, count: move.cards.length, wildTargets: move.wildTargets || {} });
  } else {
    applyPass(t, seat);
  }
  advanceAI(t);
  return true;
}
function snapshot(t, mySeat) {
  const circlePlays = t.circle.plays.map(p => ({ ...p, name: t.seats[p.seat].name }));
  return {
    id: t.id, status: t.status, round: t.round,
    level: t.level, level_rank: t.level,
    levels: { us: t.level, them: t.level },
    score: { ...t.wins }, wins: { ...t.wins },
    seats: t.seats.map(s => ({ seat: s.seat, name: s.name, ai: s.ai, is_me: s.seat === mySeat, cards_count: t.hands[s.seat].length, reported: t.reported[s.seat], rank: t.ranks.includes(s.seat) ? t.ranks.indexOf(s.seat) + 1 : null })),
    my_hand: t.hands[mySeat].map(c => ({ ...c, wild: isWild(c, t.level) })),
    circle_plays: circlePlays,
    current_seat: t.current, current_name: t.current !== null ? t.seats[t.current].name : null,
    my_turn: t.current === mySeat,
    deadline: t.deadline, timeout_sec: 30,
    tribute: t.tribute, ranks: [...t.ranks], winner: t.winner,
    over_a_fails: t.over_a_fails,
  };
}

module.exports = {
  newTable, snapshot, advanceAI, checkTimeout, parseHand, canBeat, canForm,
  chooseAiMove, isWild, rankWeight, TYPE_LABEL, TURN_TIMEOUT_MS,
  applyPlay, applyPass,
};
