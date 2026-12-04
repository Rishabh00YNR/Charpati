// Teen Patti: the games a round can be called as, how hands rank (jokers included), how a pot is split
// between winners, and how a bot judges its chances. Pure functions over plain data: the room server
// runs the game with them (engine.ts), and phones use them to label what's on the table.
import type { Card, Rank, Suit } from './engine.ts';

export type TpGameId = 'normal' | 'three' | 'closest' | 'ak47' | 'love1947';
export type JokerPick = 'none' | 'even' | 'odd';
// What the caller picked for a round. `target` only counts in Closest.
export type TpCall = { game: TpGameId; jokers: JokerPick; cards: number; target: number };

export const BOOT = 10; // everyone pays this into the pot at the start of every round
export const START_CHIPS = 1000;
// The chaal limit: raises stop once a blind chaal reaches this (a seen chaal is double). Without it a
// few raises in a row could put the whole table all in in one round.
export const STAKE_LIMIT = 8 * BOOT;
export const TP_MIN_SEATS = 2;
// How many rounds a game lasts: the host sets it before the deal. When they've been played, everyone
// votes and the host decides whether to play more (any number) or stop.
export const ROUNDS = { min: 5, max: 100, default: 5 };
export const VOTE_SEC = 90; // time for the vote; if the host hasn't decided by then, the game ends
export const CARDS = { min: 2, max: 5, default: 3 }; // cards each, picked by the caller
export const TARGET = { min: 1, max: 999, default: 45 }; // Closest
export const FACE_UP_JOKERS = 3; // Three Jokers: cards turned face up (always 3 different ranks)
export const FIRST_CALL: TpCall = { game: 'normal', jokers: 'none', cards: CARDS.default, target: TARGET.default };

// jokers: fixed ranks, 'pick' (the caller picks none, even or odd), or 'faceup' (cards turned up on the table).
export type TpGame = { id: TpGameId; name: string; text: string; jokers: Rank[] | 'pick' | 'faceup' };
export const TP_GAMES: TpGame[] = [
  { id: 'normal', name: 'Normal', text: 'Teen Patti as usual. You can add jokers.', jokers: 'pick' },
  { id: 'three', name: 'Three Jokers', text: '3 cards go face up. Their ranks are jokers.', jokers: 'faceup' },
  { id: 'closest', name: 'Closest', text: 'Make the number nearest the target.', jokers: 'pick' },
  { id: 'ak47', name: 'AK47', text: 'Every A, K, 4 and 7 is a joker.', jokers: ['A', 'K', '4', '7'] },
  { id: 'love1947', name: '1947 Love Story', text: 'Every A, 9, 4 and 7 is a joker.', jokers: ['A', '9', '4', '7'] },
];
export const tpGame = (id: TpGameId) => TP_GAMES.find(x => x.id === id) ?? TP_GAMES[0];
export const JOKER_PICKS: Record<JokerPick, { name: string; ranks: Rank[] }> = {
  none: { name: 'None', ranks: [] },
  even: { name: 'All even', ranks: ['2', '4', '6', '8', '10'] },
  odd: { name: 'All odd', ranks: ['A', '3', '5', '7', '9'] },
};

// The ranks that are jokers this round. For Three Jokers, `faceUp` holds the cards turned up on the table.
export function wildRanks(call: TpCall, faceUp: Card[]): Rank[] {
  const g = tpGame(call.game);
  if (g.jokers === 'faceup') return [...new Set(faceUp.map(c => c.r))];
  if (g.jokers === 'pick') return JOKER_PICKS[call.jokers].ranks;
  return g.jokers;
}

// "AK47, 3 cards each" / "Closest to 45, odd jokers, 2 cards each"
export function callName(call: TpCall) {
  const g = tpGame(call.game);
  const name = call.game === 'closest' ? `Closest to ${call.target}` : g.name;
  const jokers = g.jokers === 'pick' && call.jokers !== 'none' ? `, ${call.jokers} jokers` : '';
  return `${name}${jokers}, ${call.cards} cards each`;
}

export const fmt = (n: number) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ','); // 1000 -> "1,000"

// ---- Hand ranking --------------------------------------------------------------------------
// A hand's value is one number (higher wins): category, then up to three tie-breaking card values.
// Three cards: High card < Pair < Colour < Sequence < Pure sequence < Trail.
// Two cards:   High card < Colour < Sequence < Pure sequence < Pair.
// Runs: A-K-Q is the best, A-2-3 the next, then K-Q-J down to 4-3-2 (A-K, A-2, then K-Q down to 3-2).
const HI: Record<Rank, number> = { A: 14, '2': 2, '3': 3, '4': 4, '5': 5, '6': 6, '7': 7, '8': 8, '9': 9, '10': 10, J: 11, Q: 12, K: 13 };
const score = (cat: number, a = 0, b = 0, c = 0) => cat * 1e6 + a * 1e4 + b * 100 + c;
const RUNS3: { v: number; s: number[] }[] = [{ v: 15, s: [14, 13, 12] }, { v: 14, s: [14, 3, 2] }];
for (let t = 13; t >= 4; t--) RUNS3.push({ v: t, s: [t, t - 1, t - 2] });
const desc = (...v: number[]) => v.sort((a, b) => b - a);

function three(cards: Card[], wild: Set<Rank>): number {
  const nat = cards.filter(c => !wild.has(c.r));
  // A joker becomes whatever card makes the hand best: two jokers make a trail of the third card.
  if (nat.length <= 1) return score(5, nat.length ? HI[nat[0].r] : 14);
  if (nat.length === 2) {
    const [p, q] = nat, x = HI[p.r], y = HI[q.r];
    if (x === y) return score(5, x);
    const run = RUNS3.find(w => w.s.includes(x) && w.s.includes(y))?.v ?? 0;
    const suited = p.s === q.s;
    if (run) return score(suited ? 4 : 3, run);
    if (suited) return score(2, ...desc(x, y, [14, 13, 12].find(v => v !== x && v !== y)!));
    return score(1, Math.max(x, y), Math.min(x, y));
  }
  const v = desc(...nat.map(c => HI[c.r]));
  const suited = nat.every(c => c.s === nat[0].s);
  if (v[0] === v[2]) return score(5, v[0]);
  const run = RUNS3.find(w => w.s[0] === v[0] && w.s[1] === v[1] && w.s[2] === v[2])?.v ?? 0;
  if (run) return score(suited ? 4 : 3, run);
  if (suited) return score(2, v[0], v[1], v[2]);
  if (v[0] === v[1]) return score(1, v[0], v[2]);
  if (v[1] === v[2]) return score(1, v[1], v[0]);
  return score(0, v[0], v[1], v[2]);
}

function two(cards: Card[], wild: Set<Rank>): number {
  const nat = cards.filter(c => !wild.has(c.r));
  if (nat.length <= 1) return score(4, nat.length ? HI[nat[0].r] : 14); // a joker pairs the other card
  const [p, q] = nat, x = Math.max(HI[p.r], HI[q.r]), y = Math.min(HI[p.r], HI[q.r]);
  if (x === y) return score(4, x);
  const run = x === 14 && y === 13 ? 15 : x === 14 && y === 2 ? 14 : x - y === 1 ? x : 0;
  const suited = p.s === q.s;
  if (run) return score(suited ? 3 : 2, run);
  return score(suited ? 1 : 0, x, y);
}

// The value of the best hand in these cards: with 4 or 5 cards the best three count.
export function rankHand(cards: Card[], wild: Rank[]): number {
  const w = new Set(wild);
  if (cards.length < 3) return cards.length === 2 ? two(cards, w) : 0;
  let best = 0;
  for (let i = 0; i < cards.length; i++) for (let j = i + 1; j < cards.length; j++) for (let k = j + 1; k < cards.length; k++)
    best = Math.max(best, three([cards[i], cards[j], cards[k]], w));
  return best;
}

// ---- Closest ----------------------------------------------------------------------------------
// Each card is one digit (A = 1, 2 to 9 as printed, 10/J/Q/K = 0) and a joker is any digit. Players make a
// number from any of their cards in any order; the number nearest the target wins.
export const digitOf = (r: Rank) => (r === 'A' ? 1 : r === '10' || r === 'J' || r === 'Q' || r === 'K' ? 0 : Number(r));

export function closest(cards: Card[], wild: Rank[], target: number): number {
  const w = new Set(wild), have = Array<number>(10).fill(0);
  let jokers = 0;
  for (const c of cards) { if (w.has(c.r)) jokers++; else have[digitOf(c.r)]++; }
  const can = (x: number) => {
    const s = String(x);
    if (s.length > cards.length) return false;
    const need = Array<number>(10).fill(0);
    for (const ch of s) need[Number(ch)]++;
    let short = 0;
    for (let d = 0; d < 10; d++) short += Math.max(0, need[d] - have[d]);
    return short <= jokers;
  };
  // Any single card is a digit, so a number is always found within target + 9 steps.
  for (let d = 0; d <= target + 10; d++) {
    if (target - d >= 0 && can(target - d)) return target - d;
    if (can(target + d)) return target + d;
  }
  return 0;
}

// Higher is better in every game; in Closest that means nearer the target.
export function handValue(cards: Card[], call: TpCall, wild: Rank[]): number {
  return call.game === 'closest' ? -Math.abs(closest(cards, wild, call.target) - call.target) : rankHand(cards, wild);
}

const NAME: Record<number, string> = { 14: 'A', 13: 'K', 12: 'Q', 11: 'J', 10: '10', 9: '9', 8: '8', 7: '7', 6: '6', 5: '5', 4: '4', 3: '3', 2: '2' };
const PLURAL: Record<number, string> = { 14: 'Aces', 13: 'Kings', 12: 'Queens', 11: 'Jacks' };
const plural = (v: number) => PLURAL[v] ?? `${v}s`;
function runText(v: number, size: number) {
  if (v === 15) return size === 3 ? 'A K Q' : 'A K';
  if (v === 14) return size === 3 ? 'A 2 3' : 'A 2';
  return Array.from({ length: size }, (_, i) => NAME[v - i]).join(' ');
}

// "Trail of Kings", "Pure sequence A K Q", "Pair of 9s", "45, exact", "38, 7 away"
export function describeHand(cards: Card[], call: TpCall, wild: Rank[]): string {
  if (call.game === 'closest') {
    const n = closest(cards, wild, call.target), d = Math.abs(n - call.target);
    return d ? `${n}, ${d} away` : `${n}, exact`;
  }
  const s = rankHand(cards, wild), cat = Math.floor(s / 1e6), a = Math.floor(s / 1e4) % 100;
  if (cards.length === 2) {
    return [`${NAME[a]} high`, `Colour, ${NAME[a]} high`, `Sequence ${runText(a, 2)}`, `Pure sequence ${runText(a, 2)}`, `Pair of ${plural(a)}`][cat] ?? '';
  }
  return [`${NAME[a]} high`, `Pair of ${plural(a)}`, `Colour, ${NAME[a]} high`, `Sequence ${runText(a, 3)}`, `Pure sequence ${runText(a, 3)}`, `Trail of ${plural(a)}`][cat] ?? '';
}

// ---- Splitting the pot ------------------------------------------------------------------------
// put[i] = chips seat i put in this round, live[i] = still in at the end, allIn[i] = ran out of chips,
// value[i] = their hand (higher wins). The winner takes the whole pot, however much each player paid
// (a seen player paying double is the price of seeing). Only an all-in player is capped: they can win
// from each player at most what they put in themselves, and the rest goes to the best hand among the
// others (a side pot). Chips that don't divide evenly go to the winners first in `order`. Returns what
// each seat wins.
export function settle(put: number[], live: boolean[], allIn: boolean[], value: number[], order: number[]): number[] {
  const won = put.map(() => 0);
  const caps = [...new Set(order.filter(i => live[i] && allIn[i]).map(i => put[i]))].sort((a, b) => a - b);
  caps.push(Infinity);
  let prev = 0;
  for (const cap of caps) {
    let pot = 0;
    for (const p of put) pot += Math.max(0, Math.min(p, cap) - prev);
    prev = cap;
    if (!pot) continue;
    let eligible = order.filter(i => live[i] && (!allIn[i] || put[i] >= cap));
    if (!eligible.length) eligible = order.filter(i => live[i]); // only all-in players are left above this
    const best = Math.max(...eligible.map(i => value[i]));
    const winners = eligible.filter(i => value[i] === best);
    const share = Math.floor(pot / winners.length), extra = pot - share * winners.length;
    winners.forEach((i, n) => { won[i] += share + (n < extra ? 1 : 0); });
  }
  return won;
}

// ---- Bots ------------------------------------------------------------------------------------
const SUITS: Suit[] = ['♠', '♥', '♦', '♣'];
const RANKS: Rank[] = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];

// A bot's chance of beating `opponents` hands it can't see, by dealing them at random from the cards it
// doesn't know about. It knows only its own cards and the cards face up on the table, like a person.
export function winChance(mine: Card[], call: TpCall, wild: Rank[], faceUp: Card[], opponents: number, rng: () => number, samples = 150): number {
  if (opponents <= 0) return 1;
  const known = new Set([...mine, ...faceUp].map(c => c.r + c.s));
  const pool: Card[] = [];
  for (const s of SUITS) for (const r of RANKS) if (!known.has(r + s)) pool.push({ r, s });
  const need = opponents * call.cards;
  if (need > pool.length) return 0.5;
  const me = handValue(mine, call, wild);
  let wins = 0;
  for (let n = 0; n < samples; n++) {
    for (let i = 0; i < need; i++) { const j = i + Math.floor(rng() * (pool.length - i)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
    let best = -Infinity, ties = 0;
    for (let o = 0; o < opponents; o++) {
      const v = handValue(pool.slice(o * call.cards, (o + 1) * call.cards), call, wild);
      if (v > best) { best = v; ties = 0; }
      if (v === best) ties++;
    }
    if (me > best) wins++;
    else if (me === best) wins += 1 / (ties + 1);
  }
  return wins / samples;
}
