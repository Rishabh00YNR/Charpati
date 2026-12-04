// Teen Patti checks: node shared/teenpatti.check.mjs
// 1. Hand ranking: worked examples, then jokers and Closest checked against brute force.
// 2. Pots: side pots and odd chips.
// 3. Hundreds of random games (people, bots, timeouts, removals), with the rules checked after every step.
import { rankHand, handValue, describeHand, closest, settle, wildRanks, digitOf, START_CHIPS, BOOT, STAKE_LIMIT, TP_GAMES } from './teenpatti.ts';
import { newGame, join, apply, tick, nextWake, viewFor, setConnected, GEMS, IDLE_END_MS } from './engine.ts';

const fail = msg => { throw new Error(msg); };
function rngFrom(seed) { // mulberry32: repeatable randomness
  return () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const SUITS = ['♠', '♥', '♦', '♣'], RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
const DECK = SUITS.flatMap(s => RANKS.map(r => ({ r, s })));
const c = t => ({ r: t.slice(0, -1), s: { s: '♠', h: '♥', d: '♦', c: '♣' }[t.slice(-1)] }); // "Ks" -> K♠
const hand = str => str.split(' ').map(c);
const call = (game, extra = {}) => ({ game, jokers: 'none', cards: 3, target: 45, ...extra });
const stats = { brute3: 0, brute2: 0, bruteClosest: 0, games: 0, rounds: 0, shows: 0, sideShows: 0, allInShowdowns: 0, timeouts: 0, bots: 0, kicks: 0, moves: 0 };

// ---- 1. Hand ranking ------------------------------------------------------------------------
const order = (list, wild = []) => {
  for (let i = 1; i < list.length; i++) {
    const a = rankHand(hand(list[i - 1]), wild), b = rankHand(hand(list[i]), wild);
    if (!(a > b)) fail(`expected ${list[i - 1]} > ${list[i]} (${a} vs ${b})`);
  }
};
// Categories, best first, then within each category.
order(['2s 2h 2d', 'Ah Kh Qh', 'Ah Kd Qc', 'Ah Kh Jh', 'Ah Ad Kc', 'Ah Kd Jc']);
order(['Ah Ad Ac', 'Kh Kd Kc', '2h 2d 2c']);
order(['Ah Kh Qh', 'Ah 2h 3h', 'Kh Qh Jh', '5h 4h 3h', '4h 3h 2h']);
order(['As Kd Qc', '3s Ad 2c', 'Ks Qd Jc', '4s 3d 2c']);
order(['As Ks Js', 'As Ks 10s', 'As Qs Js', 'Ks Qs 10s', '5s 3s 2s']);
order(['As Ad Kc', 'As Ad 2c', 'Ks Kd Ac', '2s 2d 3c']);
order(['As Kd Jc', 'As Kd 10c', 'Ks Qd 10c', '5s 3d 2c']);
if (rankHand(hand('As Kd Qc'), []) !== rankHand(hand('Ah Kh Qd'), [])) fail('suits must not break ties');
// Best three of four or five.
if (rankHand(hand('2s 9h 9d 9c'), []) !== rankHand(hand('9h 9d 9c'), [])) fail('best three of four');
if (rankHand(hand('Ah 2c 7d Kh Qh'), []) !== rankHand(hand('Ah Kh Qh'), [])) fail('best three of five');
// Two cards: Pair > Pure sequence > Sequence > Colour > High card; A-K, then A-2, then K-Q down to 3-2.
order(['2s 2h', 'Ah Kh', 'Ah 2h', '3h 2h', 'Ah Kd', 'Ah 2d', 'Kh Qd', '3h 2d', 'Ah Qh', '4h 2h', 'Ah Qd', '4h 2d']);
// Jokers, as in the rule book.
const wild = (game, faceUp = [], jokers = 'none') => wildRanks(call(game, { jokers }), faceUp);
if (describeHand(hand('7h 9c 9d'), call('ak47'), wild('ak47')) !== 'Trail of 9s') fail('AK47: a 7 makes 9 9 9');
if (describeHand(hand('9s 5c Jh 3d'), call('three', { cards: 4 }), wild('three', hand('5d Js 2c'))) !== 'Trail of 9s') fail('Three Jokers: two jokers and a 9');
if (describeHand(hand('3h Kc Qc'), call('normal', { jokers: 'odd' }), wild('normal', [], 'odd')) !== 'Pure sequence A K Q') fail('odd jokers: 3 makes A K Q');
if (describeHand(hand('9s 6h'), call('love1947', { cards: 2 }), wild('love1947')) !== 'Pair of 6s') fail('1947: 9 pairs the 6');
if (describeHand(hand('Ks 4h 7d'), call('ak47'), wild('ak47')) !== 'Trail of Aces') fail('three jokers make A A A');
if (JSON.stringify(wild('normal', [], 'even')) !== JSON.stringify(['2', '4', '6', '8', '10'])) fail('even jokers');
if (TP_GAMES.length !== 5) fail('five games');
// Closest, as in the rule book: 4 9 5 makes 45; K 3 8 makes 38.
if (closest(hand('4s 9d 5c'), [], 45) !== 45 || describeHand(hand('4s 9d 5c'), call('closest'), []) !== '45, exact') fail('closest 45');
if (closest(hand('Kh 3c 8d'), [], 45) !== 38 || describeHand(hand('Kh 3c 8d'), call('closest'), []) !== '38, 7 away') fail('closest 38');
if (closest(hand('4s 7d 2c'), ['7'], 45) !== 45) fail('a joker is any digit');
if (closest(hand('Ks Qd'), [], 999) !== 0) fail('picture cards are 0');
if (handValue(hand('4s 4d 2c'), call('closest'), []) !== handValue(hand('4s 6d 2c'), call('closest'), [])) fail('44 and 46 are equally near 45');

// Jokers against brute force: every joker tried as every card you don't already hold.
function brute(cards, w, from = 0) {
  const j = cards.findIndex((x, k) => k >= from && w.includes(x.r));
  if (j < 0) return rankHand(cards, []);
  let best = 0;
  for (const sub of DECK) {
    if (cards.some((x, k) => k !== j && x.r === sub.r && x.s === sub.s)) continue;
    best = Math.max(best, brute(cards.map((x, k) => (k === j ? sub : x)), w, j + 1));
  }
  return best;
}
const rng0 = rngFrom(99);
const pick = (n, r = rng0) => { const d = DECK.slice(); for (let i = 0; i < n; i++) { const k = i + Math.floor(r() * (d.length - i)); [d[i], d[k]] = [d[k], d[i]]; } return d.slice(0, n); };
for (let n = 0; n < 4000; n++) {
  const size = n % 4 === 0 ? 2 : 3, cards = pick(size);
  const w = [...new Set(pick(1 + (n % 3)).map(x => x.r))];
  if (cards.filter(x => w.includes(x.r)).length > 2) continue; // three jokers: A A A, checked above
  if (rankHand(cards, w) !== brute(cards, w)) fail(`jokers wrong for ${cards.map(x => x.r + x.s)} with ${w}: ${rankHand(cards, w)} vs ${brute(cards, w)}`);
  stats[size === 2 ? 'brute2' : 'brute3']++;
}
// Closest against brute force: every arrangement of every subset, jokers as every digit.
function bruteClosest(cards, w, target) {
  let best = Infinity, bestN = 0;
  const go = (left, num) => {
    if (num !== '') { const v = Number(num), d = Math.abs(v - target); if (d < best || (d === best && v < bestN)) { best = d; bestN = v; } }
    left.forEach((x, k) => {
      const rest = left.filter((_, m) => m !== k);
      if (w.includes(x.r)) for (let dg = 0; dg < 10; dg++) go(rest, num + dg);
      else go(rest, num + digitOf(x.r));
    });
  };
  go(cards, '');
  return bestN;
}
for (let n = 0; n < 1500; n++) {
  const size = 2 + (n % 3), cards = pick(size), target = 1 + Math.floor(rng0() * 999);
  const w = n % 2 ? [] : [...new Set(pick(1).map(x => x.r))];
  const a = closest(cards, w, target), b = bruteClosest(cards, w, target);
  if (Math.abs(a - target) !== Math.abs(b - target)) fail(`closest wrong for ${cards.map(x => x.r + x.s)} target ${target}: ${a} vs ${b}`);
  stats.bruteClosest++;
}

// ---- 2. Pots ------------------------------------------------------------------------------
{
  // A is all in for 100 with the best hand; B and C put 300 each and B beats C. D packed after 50.
  const won = settle([100, 300, 300, 50], [true, true, true, false], [true, false, false, false], [9, 5, 3, 0], [0, 1, 2, 3]);
  if (won.join() !== `${100 + 100 + 100 + 50},400,0,0`) fail(`side pot: ${won}`);
  // Equal hands split; the odd chip goes to the first in order.
  const split = settle([5, 5, 1], [true, true, false], [false, false, false], [7, 7, 0], [1, 0, 2]);
  if (split.join() !== '5,6,0') fail(`split: ${split}`);
  // A packed player who put in more than anyone still in: it all goes to the winner.
  const dead = settle([40, 10, 10], [false, true, true], [false, false, false], [0, 3, 2], [0, 1, 2]);
  if (dead.join() !== '0,60,0') fail(`dead money: ${dead}`);
  // A blind player who beats a seen player takes everything, including the seen player's double bets.
  const blind = settle([10, 50], [true, true], [false, false], [5, 1], [0, 1]);
  if (blind.join() !== '60,0') fail(`blind winner: ${blind}`);
}

// ---- 3. Whole games -----------------------------------------------------------------------
const TOTAL = n => n * START_CHIPS;
function checkGame(g, label) {
  const tp = g.tp;
  if (!tp) return;
  const chips = g.seats.reduce((a, s) => a + s.tp.chips + s.tp.put, 0);
  if (chips !== TOTAL(g.seats.length)) fail(`${label}: chips ${chips} != ${TOTAL(g.seats.length)}`);
  if (g.seats.some(s => s.tp.chips < 0 || s.tp.put < 0)) fail(`${label}: negative chips`);
  const inRound = g.phase === 'play' && (tp.stage === 'bet' || tp.stage === 'side' || tp.stage === 'result' || tp.stage === 'vote');
  if (inRound || (g.phase === 'play' && tp.stage === 'call' && g.round > 0)) {
    const dealt = g.seats.reduce((a, s) => a + s.cards.length, 0);
    if (dealt + g.deck.length + tp.table.length !== 52) fail(`${label}: card count ${dealt} + ${g.deck.length} + ${tp.table.length}`);
    g.seats.forEach((s, i) => { if (s.tp.inHand ? s.cards.length !== tp.call.cards : s.cards.length) fail(`${label}: seat ${i} has ${s.cards.length} cards`); });
    const keys = new Set([...g.seats.flatMap(s => s.cards), ...g.deck, ...tp.table].map(x => x.r + x.s));
    if (keys.size !== 52) fail(`${label}: a card is duplicated`);
  }
  if (g.phase === 'play') {
    if (tp.stage === 'bet') {
      const t = g.seats[g.cur]?.tp;
      if (!t || !t.inHand || t.packed || t.allIn) fail(`${label}: turn given to seat ${g.cur} who can't bet`);
    }
    if (tp.stage === 'side' && (!tp.side || g.cur !== tp.side.to)) fail(`${label}: side show without a target`);
    if (tp.stage !== 'result' && (tp.stage !== 'vote' && g.seats[g.cur]?.bot ? g.botAt === null : g.deadline === null)) fail(`${label}: nothing will move the game on (stage ${tp.stage})`);
    if (tp.stage === 'call' && g.seats[tp.caller].bot && g.seats.some(s => !s.bot && !s.kicked && s.tp.chips > 0)) fail(`${label}: a bot calls while a person could`);
  }
  // Privacy: nobody sees cards they shouldn't, and seat passes never leak.
  const tokens = g.seats.map(s => s.token);
  for (const viewer of [...g.seats.keys(), null]) {
    const v = viewFor(g, viewer), json = JSON.stringify(v);
    if (tokens.some(t => json.includes(t))) fail(`${label}: a seat pass leaked`);
    v.seats.forEach((sv, i) => {
      const t = g.seats[i].tp;
      const ok = t.inHand && (t.shown || (viewer === i && t.seen) || (viewer !== null && g.seats[viewer].tp.knows.includes(i)));
      if (!ok && sv.cards.some(x => x !== null)) fail(`${label}: viewer ${viewer} saw seat ${i}'s cards`);
      if (ok && sv.cards.some(x => x === null)) fail(`${label}: viewer ${viewer} can't see cards they may see`);
      if (!ok && v.tp.seats[i].hand !== null) fail(`${label}: hand name leaked`);
    });
    if (v.tp.you && viewer !== g.cur) fail(`${label}: options shown to someone whose turn it isn't`);
  }
}

function randomCall(rng, players) {
  const game = TP_GAMES[Math.floor(rng() * TP_GAMES.length)].id;
  const most = Math.min(5, Math.floor(43 / players));
  return { t: 'call', game, jokers: ['none', 'even', 'odd'][Math.floor(rng() * 3)], cards: 2 + Math.floor(rng() * (most - 1)), target: 1 + Math.floor(rng() * 999) };
}

for (let n = 0; n < 250; n++) {
  const rng = rngFrom(5000 + n), g = newGame();
  let now = 1_000_000;
  const players = 2 + (n % 7); // 2 to 8
  join(g, 'Host', GEMS[0], rng, now, true);
  if (apply(g, 0, { t: 'game', game: 'teenpatti' }, now, rng) !== null) fail('could not pick Teen Patti');
  if (players > 5) apply(g, 0, { t: 'size', size: 'big' }, now, rng);
  for (let i = 1; i < players; i++) {
    if (n % 3 === 0 && i === players - 1) apply(g, 0, { t: 'addBot' }, now, rng); // some tables have a bot
    else join(g, `P${i}`, undefined, rng, now, true);
  }
  if (apply(g, 1, { t: 'start' }, now, rng) === null) fail('a non-host started');
  if (apply(g, 0, { t: 'start' }, now, rng) !== null || g.phase !== 'play' || g.tp.stage !== 'call') fail('Teen Patti did not start');
  if (g.tp.caller !== 0) fail('the host should call the first round');
  checkGame(g, `game ${n} start`);
  const lazy = n % 5 === 1 ? 1 % players : -1; // this person stops playing: their turns time out until a bot takes over
  let guard = 0, lazyMisses = 0;
  while (g.phase === 'play' && guard++ < 3000) {
    g.fx.length = 0; // the room server clears these after every update
    const label = `game ${n} step ${guard}`;
    // Long games: the host ends them.
    if (g.round >= 25) {
      if (apply(g, 0, { t: 'endGame' }, now, rng) !== null) fail(`${label}: host could not end`);
      break;
    }
    const tp = g.tp, cur = g.cur, me = g.seats[cur];
    // The planned rounds are done: people vote, bots have voted stop, the host adds rounds.
    if (tp.stage === 'vote') {
      if (g.seats.some((s, i) => s.bot && !s.kicked && tp.votes[i] !== false)) fail(`${label}: a bot did not vote stop`);
      g.seats.forEach((s, i) => { if (!s.bot && !s.kicked && apply(g, i, { t: 'vote', more: rng() < 0.5 }, now, rng) !== null) fail(`${label}: vote refused`); });
      if (players > 1 && apply(g, 1, { t: 'more', n: 3 }, now, rng) === null) fail(`${label}: a guest added rounds`);
      if (apply(g, 0, { t: 'more', n: 2 + Math.floor(rng() * 4) }, now, rng) !== null) fail(`${label}: host could not add rounds`);
      if (g.tp.stage !== 'call' || g.tp.until <= g.round) fail(`${label}: no new call after adding rounds`);
      stats.votes = (stats.votes || 0) + 1;
      checkGame(g, label);
      continue;
    }
    // Anyone still in may look at their cards at any time.
    if ((tp.stage === 'bet' || tp.stage === 'side') && rng() < 0.15) {
      const who = Math.floor(rng() * players), t = g.seats[who].tp;
      const err = apply(g, who, { t: 'see' }, now, rng);
      if ((err === null) !== (t.inHand && !t.packed)) fail(`${label}: see ${err}`);
    }
    // Now and then the host removes someone.
    if (n % 9 === 4 && guard === 40 && players > 2) {
      const victim = players - 1;
      if (apply(g, 0, { t: 'kick', seat: victim, id: g.seats[victim].id }, now, rng) !== null) fail(`${label}: kick`);
      stats.kicks++;
      checkGame(g, `${label} kick`);
      continue;
    }
    if (tp.stage === 'result' || !me || me.bot || cur === lazy) {
      const was = me?.bot, waiting = tp.stage !== 'result';
      now = nextWake(g) ?? now + 1000;
      tick(g, now, rng);
      if (me && waiting && cur === lazy && !was) { stats.timeouts++; lazyMisses++; }
      if (me && !was && me.bot) stats.bots++;
      checkGame(g, label);
      continue;
    }
    if (apply(g, (cur + 1) % players, { t: 'chaal' }, now, rng) === null) fail(`${label}: played out of turn`);
    const act = m => { const err = apply(g, cur, m, now, rng); if (err) fail(`${label}: ${m.t} refused: ${err}`); stats.moves++; checkGame(g, label); };
    if (tp.stage === 'call') {
      if (apply(g, (cur + 1) % players, randomCall(rng, players), now, rng) === null) fail(`${label}: the wrong player called`);
      const roundBefore = g.round;
      act(randomCall(rng, g.seats.filter(s => !s.kicked && s.tp.chips > 0).length));
      if (g.round !== roundBefore + 1) fail(`${label}: no deal after the call`);
      stats.rounds++;
    } else if (tp.stage === 'side') {
      act({ t: 'reply', accept: rng() < 0.5 });
    } else {
      const v = viewFor(g, cur).tp.you;
      if (!v) fail(`${label}: no options on your turn`);
      const r = rng();
      if (v.show !== null && r < 0.3) { act({ t: 'show' }); stats.shows++; }
      else if (v.side !== null && r < 0.3) { act({ t: 'sideshow' }); stats.sideShows++; }
      else if (r < 0.15) act({ t: 'pack' });
      else if (r < 0.35 && v.raise !== null) act({ t: 'raise' });
      else if (r < 0.45 && v.raise === null && apply(g, cur, { t: 'raise' }, now, rng) === null) fail(`${label}: raised without the chips`);
      else act({ t: 'chaal' });
      if (g.tp.stage === 'result' && g.tp.last.how === 'allin') stats.allInShowdowns++;
    }
    now += 1500;
  }
  if (g.phase !== 'end') fail(`game ${n} never ended (stage ${g.tp.stage}, round ${g.round})`);
  checkGame(g, `game ${n} end`);
  const v = viewFor(g, 0);
  if (!v.winners?.length || v.winners.some(i => g.seats[i].kicked)) fail(`game ${n}: bad winners ${v.winners}`);
  const most = Math.max(...g.seats.filter(s => !s.kicked).map(s => s.tp.chips));
  if (v.winners.some(i => g.seats[i].tp.chips !== most)) fail(`game ${n}: winner doesn't have the most chips`);
  if (lazy >= 0 && lazyMisses >= 3 && !g.seats[lazy].bot) fail(`game ${n}: ${lazyMisses} missed turns but no bot`);
  // A new game: everyone back to 1,000 (removed players gone).
  if (apply(g, 0, { t: 'rematch' }, now, rng) !== null) fail(`game ${n}: rematch`);
  if (g.phase === 'play' && g.seats.some(s => s.tp.chips !== START_CHIPS || s.kicked)) fail(`game ${n}: rematch did not reset chips`);
  stats.games++;
}

// ---- 4. Scenarios ---------------------------------------------------------------------------
function table(names, seed = 1) {
  const rng = rngFrom(seed), g = newGame();
  const now = 50_000_000;
  names.forEach(nm => join(g, nm, undefined, rng, now, true));
  apply(g, 0, { t: 'game', game: 'teenpatti' }, now, rng);
  apply(g, 0, { t: 'start' }, now, rng);
  return { g, rng, now };
}
// Deal a fixed hand to each seat, as if the cards fell that way (the rest of the deck stays in the pile).
function rig(g, hands) {
  hands.forEach((h, i) => { g.seats[i].cards = hand(h); });
  const used = new Set([...g.seats.flatMap(s => s.cards), ...g.tp.table].map(x => x.r + x.s));
  g.deck = DECK.filter(x => !used.has(x.r + x.s)).map(x => ({ ...x }));
}
{
  // Blind and seen amounts, raises, a show: Normal, 3 players.
  const { g, rng, now } = table(['A', 'B', 'C']);
  if (apply(g, 0, { t: 'call', game: 'normal', jokers: 'none', cards: 3 }, now, rng) !== null) fail('call');
  if (g.seats.some(s => s.tp.chips !== START_CHIPS - BOOT) || viewFor(g, 0).tp.pot !== 3 * BOOT) fail('boot');
  if (g.cur !== 1) fail('betting should start after the caller');
  rig(g, ['2s 2h 2d', 'Ah Kd Qc', '5s 3d 9c']);
  const ok = (seat, m) => { const e = apply(g, seat, m, now, rng); if (e) fail(`${m.t}: ${e}`); };
  ok(1, { t: 'chaal' }); // B blind: 10
  ok(2, { t: 'see' });
  if (apply(g, 2, { t: 'sideshow' }, now, rng) === null) fail('side show to a blind player');
  ok(2, { t: 'chaal' }); // C seen: 20
  ok(0, { t: 'raise' }); // A blind raises: 20, stake 20
  if (g.tp.stake !== 20) fail('raise doubles the stake');
  ok(1, { t: 'chaal' }); // B blind: 20
  ok(2, { t: 'raise' }); // C seen raises: 80, stake 40
  if (g.tp.stake !== 40 || g.seats[2].tp.put !== 10 + 20 + 80) fail(`seen raise: stake ${g.tp.stake}, put ${g.seats[2].tp.put}`);
  if (apply(g, 0, { t: 'show' }, now, rng) === null) fail('show with three players in');
  ok(0, { t: 'pack' });
  // B (blind) asks C (seen) for a show, paying the blind stake.
  ok(1, { t: 'show' });
  if (!g.log.some(l => l.t === 'B paid 40 for a show.')) fail('a blind show costs the stake');
  if (g.tp.stage !== 'result' || g.tp.last.how !== 'show' || g.tp.last.winners.join() !== '1') fail(`show: ${JSON.stringify(g.tp.last)}`);
  if (!viewFor(g, null).seats[2].cards.every(Boolean) || viewFor(g, null).seats[0].cards.some(Boolean)) fail('a show turns up the two hands only');
  // B put in 10 + 10 + 20 + 40 = 80 and wins the whole pot: 30 + 20 + 20 + 80 + 40 (everyone's bets) = 190 + 30 boots.
  if (g.seats[1].tp.chips !== START_CHIPS - 80 + 30 + 10 + 20 + 20 + 20 + 80 + 40) fail(`B should win the whole pot: ${g.seats.map(s => s.tp.chips)}`);
  if (g.seats.reduce((a, s) => a + s.tp.chips, 0) !== 3 * START_CHIPS) fail('pot not paid out');
  // The winner calls next.
  tick(g, nextWake(g), rng);
  if (g.tp.stage !== 'call' || g.tp.caller !== 1) fail('the winner should call the next round');
}
{
  // Side show: accepted, the lower hand packs; refused; equal hands: the one who asked packs.
  const { g, rng, now } = table(['A', 'B', 'C', 'D'], 7);
  apply(g, 0, { t: 'call', game: 'normal', cards: 3 }, now, rng);
  rig(g, ['2s 3h 9d', 'Ks Kh 4d', 'Qs Qh 5d', '7s 7h 8d']);
  [1, 2, 3, 0].forEach(i => apply(g, i, { t: 'see' }, now, rng));
  apply(g, 1, { t: 'chaal' }, now, rng);
  if (apply(g, 2, { t: 'sideshow' }, now, rng) !== null || g.tp.stage !== 'side' || g.cur !== 1) fail('side show request');
  if (apply(g, 2, { t: 'reply', accept: true }, now, rng) === null) fail('the asker answered their own side show');
  apply(g, 1, { t: 'reply', accept: true }, now, rng);
  if (!g.seats[2].tp.packed || g.seats[1].tp.packed) fail('the lower hand (Q Q) should pack');
  if (!viewFor(g, 1).seats[2].cards.every(Boolean) || viewFor(g, 3).seats[2].cards.some(Boolean)) fail('only the two players see the side show');
  if (g.cur !== 3) fail('play moves on after the side show');
  apply(g, 3, { t: 'sideshow' }, now, rng); // D asks B (C packed, so B is just before D)
  if (g.tp.side?.to !== 1) fail(`side show should go to B, went to ${g.tp.side?.to}`);
  apply(g, 1, { t: 'reply', accept: false }, now, rng);
  if (g.seats[3].tp.packed || g.seats[1].tp.packed || g.cur !== 0) fail('a refused side show changes nothing');
  stats.sideShows += 2;
}
{
  // All in: a short stack can only win what they matched; the rest is a side pot.
  const { g, rng, now } = table(['A', 'B', 'C'], 11);
  g.seats[1].tp.chips = 30;
  apply(g, 0, { t: 'call', game: 'normal', cards: 3 }, now, rng);
  rig(g, ['5s 6h 9d', 'As Ah Ad', 'Ks Kh Kd']);
  [0, 1, 2].forEach(i => apply(g, i, { t: 'see' }, now, rng));
  apply(g, 1, { t: 'chaal' }, now, rng); // B: 20 left, chaal 20 -> all in
  if (!g.seats[1].tp.allIn) fail('B should be all in');
  apply(g, 2, { t: 'raise' }, now, rng); // C: 40
  apply(g, 0, { t: 'chaal' }, now, rng); // A: 40
  apply(g, 2, { t: 'chaal' }, now, rng);
  apply(g, 0, { t: 'pack' }, now, rng); // A packs: B (all in) and C go to the end
  if (g.tp.stage !== 'result' || g.tp.last.how !== 'allin') fail('all-in showdown');
  // B put 30, so B wins 30 from each of the three; C gets the rest back.
  if (g.seats[1].tp.chips !== 90 || g.seats.reduce((a, s) => a + s.tp.chips, 0) !== 1000 + 30 + 1000) fail(`side pot: ${g.seats.map(s => s.tp.chips)}`);
  stats.allInShowdowns++;
}
{
  // Closest: the nearest number wins; equal distances split.
  const { g, rng, now } = table(['A', 'B'], 13);
  apply(g, 0, { t: 'call', game: 'closest', cards: 3, target: 45 }, now, rng);
  rig(g, ['4s 6d 2c', '4h 4d Kc']); // 46 and 44: one away each
  apply(g, 1, { t: 'show' }, now, rng); // B pays 10 for the show: the pot is 30, split 15 each
  if (g.tp.last.winners.length !== 2 || g.seats[0].tp.chips !== START_CHIPS + 5 || g.seats[1].tp.chips !== START_CHIPS - 5) fail(`closest tie: ${g.seats.map(s => s.tp.chips)}`);
}
{
  // Out of time: a turn packs; a call repeats the last one; a side show is refused; 3 misses bring a bot.
  const { g, rng } = table(['A', 'B', 'C'], 17);
  let now = 60_000_000;
  tick(g, now + 31_000, rng); now += 31_000;
  if (g.tp.stage !== 'bet' || g.tp.call.game !== 'normal' || g.seats[0].misses !== 1) fail('a missed call should repeat the last call');
  tick(g, now + 31_000, rng); now += 31_000;
  if (!g.seats[1].tp.packed) fail('a missed turn packs');
  if (g.seats[1].bot) fail('one miss is not enough for a bot');
  // Everyone gone: the game pauses, then ends with chips refunded.
  g.seats.forEach((_, i) => setConnected(g, i, false, now));
  if (g.idleSince === null) fail('Teen Patti did not pause');
  tick(g, now + IDLE_END_MS, rng);
  if (g.phase !== 'end' || g.endReason !== 'abandoned' || g.seats.reduce((a, s) => a + s.tp.chips, 0) !== 3 * START_CHIPS) fail('abandoned game should refund the pot');
}
{
  // The host removes the player whose turn it is, and the caller.
  const { g, rng, now } = table(['A', 'B', 'C'], 19);
  if (apply(g, 0, { t: 'kick', seat: 0 }, now, rng) === null) fail('host removed themself');
  apply(g, 0, { t: 'call', game: 'ak47', cards: 3 }, now, rng);
  apply(g, 0, { t: 'kick', seat: 1, id: g.seats[1].id }, now, rng);
  if (!g.seats[1].tp.packed || g.cur !== 2) fail('a removed player packs and the turn moves on');
  apply(g, 2, { t: 'pack' }, now, rng);
  if (g.tp.stage !== 'result' || g.tp.last.winners.join() !== '0') fail('last player in wins');
  tick(g, nextWake(g), rng);
  if (g.phase !== 'play' || g.tp.stage !== 'call' || g.tp.caller !== 0) fail('A won, so A calls next');
  apply(g, 0, { t: 'call', game: 'normal', cards: 3 }, now, rng);
  if (g.seats[1].tp.inHand || g.seats[1].cards.length || !viewFor(g, 0).tp.seats[1].out) fail('a removed player was dealt in');
  // Host ends the game mid-round: chips in the pot go back.
  const r = table(['A', 'B', 'C'], 23);
  apply(r.g, 0, { t: 'call', game: 'three', cards: 4 }, r.now, r.rng);
  if (r.g.tp.table.length < 3 || new Set(r.g.tp.table.map(x => x.r)).size !== 3 || r.g.tp.wild.length !== 3) fail('three jokers on the table');
  apply(r.g, 1, { t: 'raise' }, r.now, r.rng);
  apply(r.g, 0, { t: 'endGame' }, r.now, r.rng);
  if (r.g.phase !== 'end' || r.g.seats.some(s => s.tp.chips !== START_CHIPS)) fail('ending mid-round should give the pot back');
}
{
  // The chaal limit: raises stop once a blind chaal reaches 8 boots; a chaal is still allowed.
  const { g, rng, now } = table(['A', 'B'], 37);
  apply(g, 0, { t: 'call', game: 'normal', cards: 3 }, now, rng);
  const raise = seat => apply(g, seat, { t: 'raise' }, now, rng);
  let seat = 1, n = 0;
  while (raise(seat) === null) { seat = 1 - seat; n++; }
  if (g.tp.stake !== STAKE_LIMIT || n !== Math.log2(STAKE_LIMIT / BOOT)) fail(`limit: stake ${g.tp.stake} after ${n} raises`);
  if (viewFor(g, seat).tp.you.raise !== null) fail('raise offered at the limit');
  if (apply(g, seat, { t: 'chaal' }, now, rng) !== null) fail('chaal at the limit');
}
{
  // Rounds: the host sets them before the deal (at least 5); after the last one everyone votes, bots vote
  // stop, the host adds more or the game ends when nobody decides.
  const rng = rngFrom(41), g = newGame();
  let now = 80_000_000;
  join(g, 'Host', undefined, rng, now, true); join(g, 'Guest', undefined, rng, now, true);
  apply(g, 0, { t: 'game', game: 'teenpatti' }, now, rng);
  apply(g, 0, { t: 'addBot' }, now, rng);
  if (apply(g, 0, { t: 'rounds', n: 4 }, now, rng) === null) fail('4 rounds accepted');
  if (apply(g, 1, { t: 'rounds', n: 8 }, now, rng) === null) fail('a guest set the rounds');
  if (apply(g, 0, { t: 'rounds', n: 6 }, now, rng) !== null || viewFor(g, 1).rounds !== 6) fail('host could not set 6 rounds');
  apply(g, 0, { t: 'start' }, now, rng);
  if (g.tp.until !== 6 || apply(g, 0, { t: 'rounds', n: 9 }, now, rng) === null) fail('rounds changed mid-game');
  // Play rounds quickly: the caller calls Normal and everyone after them packs.
  const playRound = () => {
    const caller = g.cur;
    if (g.seats[caller].bot) fail('a bot was asked to call');
    apply(g, caller, { t: 'call', game: 'normal', cards: 3 }, now, rng);
    for (let k = 0; k < 10 && g.tp.stage === 'bet'; k++) {
      if (g.seats[g.cur].bot) { now = nextWake(g); tick(g, now, rng); } else apply(g, g.cur, { t: 'pack' }, now, rng);
    }
    if (g.tp.stage !== 'result') fail(`round did not end: ${g.tp.stage}`);
    now = nextWake(g); tick(g, now, rng);
  };
  for (let r = 0; r < 6 && g.phase === 'play' && g.tp.stage === 'call'; r++) playRound();
  if (g.tp.stage !== 'vote' || g.round !== 6) fail(`no vote after round 6 (stage ${g.tp.stage}, round ${g.round})`);
  const v = viewFor(g, 1).tp;
  if (v.votes[2] !== false || v.votes[0] !== null || v.votes[1] !== null) fail(`votes at the start: ${v.votes}`);
  if (apply(g, 1, { t: 'vote', more: true }, now, rng) !== null || viewFor(g, 0).tp.votes[1] !== true) fail('guest vote');
  if (apply(g, 1, { t: 'more', n: 2 }, now, rng) === null) fail('a guest added rounds');
  if (apply(g, 0, { t: 'more', n: 0 }, now, rng) === null) fail('0 more rounds accepted');
  if (apply(g, 0, { t: 'more', n: 2 }, now, rng) !== null || g.tp.until !== 8 || g.tp.stage !== 'call' || g.tp.votes !== null) fail('host could not add 2 rounds');
  for (let r = 0; r < 2 && g.phase === 'play' && g.tp.stage === 'call'; r++) playRound();
  if (g.tp.stage !== 'vote' || g.round !== 8) fail('no second vote after round 8');
  // Nobody decides: the game ends, most chips wins.
  tick(g, g.deadline - 1, rng);
  if (g.phase !== 'play') fail('the vote ended early');
  tick(g, g.deadline, rng);
  if (g.phase !== 'end' || g.endReason !== 'rounds' || !viewFor(g, 0).winners?.length) fail('vote timeout should end the game');
  // A new game uses the rounds the host set.
  apply(g, 0, { t: 'rematch' }, now, rng);
  if (g.tp.until !== 6 || g.round !== 0) fail('a new game should start over at 6 rounds');
  // When a bot wins a round, the host calls the next one.
  const h = newGame(), hr = rngFrom(47);
  let t = 90_000_000;
  join(h, 'Host', undefined, hr, t, true); join(h, 'Guest', undefined, hr, t, true);
  apply(h, 0, { t: 'game', game: 'teenpatti' }, t, hr); apply(h, 0, { t: 'addBot' }, t, hr); apply(h, 0, { t: 'start' }, t, hr);
  apply(h, 0, { t: 'call', game: 'normal', cards: 3 }, t, hr);
  apply(h, 1, { t: 'pack' }, t, hr); // Guest packs; then the bot bets and the host packs too
  while (h.tp.stage === 'bet') { if (h.seats[h.cur].bot) { t = nextWake(h); tick(h, t, hr); } else apply(h, h.cur, { t: 'pack' }, t, hr); }
  if (h.tp.last?.winners[0] !== 2) fail(`the bot should have won: ${JSON.stringify(h.tp.last)}`);
  tick(h, nextWake(h), hr);
  if (h.tp.stage !== 'call' || h.tp.caller !== 0) fail(`a bot won, so the host should call; caller ${h.tp.caller}`);
}
{
  // Bad calls and moves are refused.
  const { g, rng, now } = table(['A', 'B'], 29);
  const no = (seat, m, why) => { if (apply(g, seat, m, now, rng) === null) fail(why); };
  no(0, { t: 'call', game: 'poker' }, 'unknown game');
  no(0, { t: 'call', game: 'normal', cards: 6 }, '6 cards');
  no(0, { t: 'call', game: 'normal', cards: 1 }, '1 card');
  no(0, { t: 'call', game: 'closest', cards: 3, target: 0 }, 'target 0');
  no(0, { t: 'chaal' }, 'chaal before the deal');
  no(1, { t: 'see' }, 'see before the deal');
  apply(g, 0, { t: 'call', game: 'ak47', jokers: 'even', cards: 2 }, now, rng);
  if (g.tp.call.jokers !== 'none' || g.tp.wild.join() !== 'A,K,4,7') fail('AK47 jokers are fixed');
  no(0, { t: 'chaal' }, 'chaal out of turn');
  no(1, { t: 'sideshow' }, 'side show with two players');
  no(1, { t: 'reply', accept: true }, 'reply with no side show');
  g.seats[1].tp.chips = 15;
  no(1, { t: 'raise' }, 'raise without the chips');
}
{
  // Charpati rooms still default to Charpati, and only the host picks the game, before the deal.
  const rng = rngFrom(31), g = newGame(), now = 70_000_000;
  join(g, 'H', undefined, rng, now); join(g, 'G', undefined, rng, now);
  if (g.game !== 'charpati' || viewFor(g, 0).game !== 'charpati' || viewFor(g, 0).tp !== null) fail('new rooms play Charpati');
  if (apply(g, 1, { t: 'game', game: 'teenpatti' }, now, rng) === null) fail('a guest picked the game');
  if (apply(g, 0, { t: 'start' }, now, rng) === null) fail('Charpati started with two players');
  apply(g, 0, { t: 'game', game: 'teenpatti' }, now, rng);
  if (apply(g, 0, { t: 'start' }, now, rng) !== null) fail('two can play Teen Patti');
  if (apply(g, 0, { t: 'game', game: 'charpati' }, now, rng) === null) fail('changed the game mid-game');
}
console.log('All Teen Patti checks passed.', stats);
