// The rules, run by the room server: the room itself (seats, bots, timers, pausing) and both games it
// can play, Charpati and Teen Patti (whose hands and pots are in teenpatti.ts). Plain functions over
// plain data (no network, no clock of its own), so the same code runs on Cloudflare and in tests.
// Phones never receive a Game: only viewFor(game, seat), which leaves out every card that player
// isn't allowed to see.
import {
  BOOT, CARDS, FACE_UP_JOKERS, FIRST_CALL, ROUNDS, STAKE_LIMIT, START_CHIPS, TARGET, TP_GAMES, TP_MIN_SEATS, VOTE_SEC,
  callName, describeHand, fmt, handValue, settle, tpGame, wildRanks, winChance,
  type JokerPick, type TpCall, type TpGameId,
} from './teenpatti.ts';

export type Suit = '♠' | '♥' | '♦' | '♣';
export type Rank = 'A' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9' | '10' | 'J' | 'Q' | 'K';
export type Card = { r: Rank; s: Suit };
export type Gem = 'topaz' | 'ruby' | 'sapphire' | 'emerald' | 'amethyst' | 'turquoise' | 'rose' | 'pearl';
export type PowerRank = '7' | 'K' | 'Q' | 'J';

export const RANKS: Rank[] = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
export const SUITS: Suit[] = ['♠', '♥', '♦', '♣'];
export const GEMS: Gem[] = ['topaz', 'ruby', 'sapphire', 'emerald', 'amethyst', 'turquoise', 'rose', 'pearl'];
export const HAND = 4; // cards each at a table of up to 5
export const MIN_SEATS = 3;
// Each room plays one of two games; the host picks it before the deal.
export type GameKind = 'charpati' | 'teenpatti';
export const minSeats = (game: GameKind) => (game === 'teenpatti' ? TP_MIN_SEATS : MIN_SEATS);
// Up to 5 players on any device; a big table seats up to 8 and is for laptops and desktops only.
export type TableSize = 'small' | 'big';
export const SEAT_LIMIT: Record<TableSize, number> = { small: 5, big: 8 };
export const MAX_SEATS = SEAT_LIMIT.big;
// With 6 to 8 players everyone gets 3 cards instead of 4. Everything else plays the same.
export const handSize = (players: number) => (players > SEAT_LIMIT.small ? 3 : HAND);
export const TIMER = { min: 15, max: 120, step: 5, default: 30 }; // seconds per turn; the host can change it
export const MEMO_SEC = 45; // time everyone gets to memorise their cards
export const MISSES_FOR_BOT = 3; // missed turns in a row before a bot takes the seat
// Bots take their time so everyone can follow: 3 to 5 seconds after their turn starts (so the last
// move has finished moving on everyone's screen) before they draw, then a moment to think.
export const BOT_WAIT_MS = { min: 3000, max: 5000 };
export const BOT_DECIDE_MS = 2200;
const botWait = (g: Game) => BOT_WAIT_MS.min + ((g.deck.length * 7 + g.cur * 3) % 5) * ((BOT_WAIT_MS.max - BOT_WAIT_MS.min) / 4);
// When nobody is really playing (every seat is disconnected or run by a bot) the game pauses, and ends
// after this long unless someone comes back. Short enough to stop bots playing an empty table,
// long enough that a phone locking for a moment doesn't end the game.
export const IDLE_END_MS = 2 * 60 * 1000;
// A lobby or results screen that nobody touches for this long closes, even with tabs left open.
export const ROOM_IDLE_CLOSE_MS = 30 * 60 * 1000;

export const POWERS: Record<PowerRank, { name: string; text: string }> = {
  '7': { name: 'Swap', text: "Swap one of your cards with one of another player's cards. Nobody looks." },
  K: { name: 'Look', text: 'Look at all your own cards. You can’t move them.' },
  Q: { name: 'Shuffle', text: 'Mix up another player’s cards.' },
  J: { name: 'Peek', text: 'Look at all of one other player’s cards.' },
};
export const isPower = (c: Card): c is Card & { r: PowerRank } => c.r in POWERS;
// Power cards never reach a hand (they're kept out of the deal and thrown away after use), so only A-10 count.
export const points = (c: Card) => (c.r === 'A' ? 1 : Number(c.r));
export const total = (cards: Card[]) => cards.reduce((a, c) => a + points(c), 0);
export const label = (c: Card) => c.r + c.s;

export type Seat = {
  id: string; // public
  token: string; // secret: only this player's phone knows it; used to rejoin the same seat
  name: string;
  gem: Gem;
  cards: Card[];
  connected: boolean;
  ready: boolean; // finished memorising
  misses: number; // turns in a row that ran out of time
  bot: boolean;
  kicked?: boolean; // removed by the host mid-game: a bot plays out their cards; dropped before the next game
  robot?: boolean; // a bot the host added to fill a seat (never a person); stays for rematches
  wide?: boolean; // joined on a laptop or desktop (a big table needs one); bots count as wide
  tp?: TpSeat; // Teen Patti: chips and this round's bets
};
// Names for bots the host adds. Up to 12 characters, like player names.
export const BOT_NAMES = ['Alex', 'Sam', 'Max', 'Leo', 'Mia', 'Zoe', 'Kai', 'Ivy'];
export type Step = 'draw' | 'choose' | 'p7' | 'pK' | 'pQ' | 'pJ';
export type LogEntry = { t: string; seat: number | null };
// What just happened, so phones can animate it. Cleared after every broadcast.
export type Fx =
  | { k: 'deal' }
  | { k: 'draw'; seat: number }
  | { k: 'power'; seat: number; r: PowerRank }
  | { k: 'place'; seat: number; i: number }
  | { k: 'throw'; seat: number }
  | { k: 'swap'; a: [number, number]; b: [number, number] }
  | { k: 'shuffle'; seat: number }
  | { k: 'end' }
  // Teen Patti
  | { k: 'boot' } // everyone dealt in puts the boot in the pot
  | { k: 'bet'; seat: number; amount: number }
  | { k: 'see'; seat: number }
  | { k: 'pack'; seat: number }
  | { k: 'side'; a: number; b: number } // a side show: these two saw each other's cards
  | { k: 'show' } // hands turned up for everyone
  | { k: 'win'; seat: number; amount: number };

export type Game = {
  phase: 'lobby' | 'memorize' | 'play' | 'end' | 'closed';
  game: GameKind;
  rounds: number; // Teen Patti: how many rounds the host set before the deal
  tp: TpState | null; // Teen Patti only, from the deal on
  size: TableSize; // up to 5 seats, or up to 8 on wide screens only
  seats: Seat[];
  deck: Card[];
  discard: Card[];
  starter: number;
  cur: number;
  step: Step;
  drawn: Card | null;
  peek: { target: number } | null; // a K or J look in progress: whose cards the current player is looking at
  timerSec: number;
  deadline: number | null; // ms timestamp when the current turn (or memorising) runs out
  botAt: number | null; // when the bot playing the current seat acts next
  idleSince: number | null; // set while nobody is really playing: the game is paused
  // Why the last game ended. Teen Patti: 'chips' = one player has them all, 'bots' = only bots have chips
  // left, 'rounds' = the planned rounds were played and nobody chose to play more.
  endReason: 'deck' | 'abandoned' | 'host' | 'chips' | 'bots' | 'rounds' | null;
  lastActivity: number; // when someone last did something (for closing forgotten lobbies and results screens)
  round: number;
  log: LogEntry[];
  fx: Fx[];
};

export type Move =
  | { t: 'join'; name: string; gem?: Gem; wide?: boolean }
  | { t: 'leave' }
  | { t: 'gem'; gem: Gem }
  | { t: 'timer'; sec: number }
  | { t: 'start'; fill?: boolean } // fill: seat bots until there are enough players, then start
  | { t: 'arrange'; a: number; b: number }
  | { t: 'ready' }
  | { t: 'draw' }
  | { t: 'place'; i: number }
  | { t: 'throw' }
  | { t: 'swap7'; mine: number; seat: number; i: number }
  | { t: 'shuffleQ'; seat: number }
  | { t: 'look' }
  | { t: 'peekJ'; seat: number }
  | { t: 'done' }
  | { t: 'takeBack' }
  | { t: 'rematch' }
  // Host only
  | { t: 'kick'; seat: number; id?: string } // id guards against removing the wrong person if seats just shifted
  | { t: 'addBot' }
  | { t: 'size'; size: TableSize }
  | { t: 'renameBot'; seat: number; id: string; name: string }
  | { t: 'endGame' }
  | { t: 'game'; game: GameKind }
  | { t: 'rounds'; n: number } // Teen Patti, before the deal
  | { t: 'more'; n: number } // Teen Patti, after the vote: play n more rounds
  // Teen Patti
  | { t: 'vote'; more: boolean } // after the last planned round: play more, or stop
  | { t: 'call'; game: TpGameId; jokers?: JokerPick; cards?: number; target?: number } // the caller picks this round
  | { t: 'see' } // look at your cards (any time in a round)
  | { t: 'chaal' }
  | { t: 'raise' }
  | { t: 'pack' }
  | { t: 'show' }
  | { t: 'sideshow' }
  | { t: 'reply'; accept: boolean }; // to a side show you were asked for

export type Rng = () => number; // [0, 1)

function shuffleInPlace<T>(a: T[], rng: Rng): T[] {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
const randomId = (rng: Rng, n = 24) => Array.from({ length: n }, () => 'abcdefghijkmnpqrstuvwxyz23456789'[Math.floor(rng() * 32)]).join('');

export function newGame(): Game {
  return {
    phase: 'lobby', game: 'charpati', rounds: ROUNDS.default, tp: null, size: 'small', seats: [], deck: [], discard: [], starter: 0, cur: 0, step: 'draw', drawn: null, peek: null,
    timerSec: TIMER.default, deadline: null, botAt: null, idleSince: null, endReason: null, lastActivity: 0, round: 0, log: [], fx: [],
  };
}

const waiting = (g: Game) => (g.phase === 'lobby' || g.phase === 'end') && g.seats.length > 0;

function closeRoom(g: Game) {
  g.phase = 'closed';
  g.deadline = null;
  g.botAt = null;
  g.idleSince = null;
  log(g, 'Nobody played for 30 minutes, so this room closed.');
}

// ---- Pausing when nobody is playing ---------------------------------------------------------
const inGame = (g: Game) => g.phase === 'memorize' || g.phase === 'play';
const nobodyPlaying = (g: Game) => g.seats.every(s => s.bot || !s.connected);

// Call after anything that changes who is connected or who is a bot.
function updateIdle(g: Game, now: number) {
  if (!inGame(g)) { g.idleSince = null; return; }
  if (nobodyPlaying(g)) {
    if (g.idleSince === null) {
      g.idleSince = now;
      log(g, 'Nobody is playing right now, so the game is paused.');
    }
  } else if (g.idleSince !== null) {
    // Someone is back: carry on with fresh time on the clock.
    g.idleSince = null;
    log(g, 'Someone is back. The game carries on.');
    if (g.game === 'teenpatti' && g.tp) {
      tpClock(g, now);
    } else if (g.phase === 'play') {
      g.deadline = now + g.timerSec * 1000;
      g.botAt = g.seats[g.cur].bot ? now + botWait(g) : null;
    } else {
      g.deadline = now + MEMO_SEC * 1000;
    }
  }
}

// The room server tells the engine when a phone connects or goes away.
export function setConnected(g: Game, seat: number, connected: boolean, now: number) {
  const s = g.seats[seat];
  if (!s || s.connected === connected) return;
  s.connected = connected;
  updateIdle(g, now);
}

function endAbandoned(g: Game, now: number) {
  tpRefund(g);
  g.phase = 'end';
  g.endReason = 'abandoned';
  g.lastActivity = now;
  g.deadline = null;
  g.botAt = null;
  g.idleSince = null;
  g.drawn = null;
  g.peek = null;
  g.fx.push({ k: 'end' });
  log(g, 'Everyone left or stopped playing, so the game ended.');
}

// The host is the first player still connected; they start the game, set the timer and call rematches.
export const hostIndex = (g: Game) => g.seats.findIndex(s => s.connected);

function log(g: Game, t: string, seat: number | null = null) {
  g.log.push({ t, seat });
  if (g.log.length > 60) g.log.shift();
}

export const seatLimit = (g: Game) => SEAT_LIMIT[g.size ?? 'small'];
const fullMsg = (g: Game) => `This table is full (${seatLimit(g)} players).`;
export const BIG_TABLE_PHONE = 'This is a big table for laptops and desktops. Open the link on a computer to join.';

export function join(g: Game, rawName: string, gem: Gem | undefined, rng: Rng, now: number, wide = false): { seat: number; token: string } | { error: string } {
  if (g.phase === 'closed') return { error: 'This room has closed. Create a new room.' };
  if (g.phase !== 'lobby') return { error: 'This game has already started.' };
  g.lastActivity = now;
  if (g.seats.length >= seatLimit(g)) return { error: fullMsg(g) };
  if (g.size === 'big' && !wide) return { error: BIG_TABLE_PHONE };
  const name = cleanName(g, rawName, `Player ${g.seats.length + 1}`);
  const used = new Set(g.seats.map(s => s.gem));
  const pick = gem && !used.has(gem) ? gem : GEMS.find(x => !used.has(x))!;
  const seat: Seat = { id: randomId(rng, 8), token: randomId(rng), name, gem: pick, cards: [], connected: true, ready: false, misses: 0, bot: false, wide };
  g.seats.push(seat);
  log(g, `${name} sat down.`, g.seats.length - 1);
  return { seat: g.seats.length - 1, token: seat.token };
}

// Up to 12 characters, and never the same as someone else at the table ("Sam" becomes "Sam 2").
function cleanName(g: Game, raw: unknown, fallback: string, except = -1) {
  let name = String(raw ?? '').replace(/\s+/g, ' ').trim().slice(0, 12) || fallback;
  const taken = new Set(g.seats.filter((_, i) => i !== except).map(s => s.name.toLowerCase()));
  for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${name.replace(/ \d+$/, '')} ${n}`;
  return name;
}

// A bot the host adds to fill a seat. Nobody holds its seat pass, so no phone can ever play as it.
function seatBot(g: Game, rng: Rng) {
  const names = new Set(g.seats.map(s => s.name.toLowerCase()));
  const used = new Set(g.seats.map(s => s.gem));
  const name = BOT_NAMES.find(x => !names.has(x.toLowerCase())) ?? cleanName(g, 'Bot', 'Bot');
  g.seats.push({ id: randomId(rng, 8), token: randomId(rng), name, gem: GEMS.find(x => !used.has(x))!, cards: [], connected: false, ready: true, misses: 0, bot: true, robot: true, wide: true });
  log(g, `${name} joined the table.`, g.seats.length - 1);
}

function deal(g: Game, now: number, rng: Rng) {
  // Nobody is dealt a power card: all 16 of them go into the draw pile.
  const all: Card[] = [];
  for (const s of SUITS) for (const r of RANKS) all.push({ r, s });
  shuffleInPlace(all, rng);
  const plain = all.filter(c => !isPower(c));
  const hand = handSize(g.seats.length);
  for (const seat of g.seats) {
    seat.cards = plain.splice(0, hand);
    seat.ready = seat.bot; // bots don't need time to memorise
    seat.misses = 0;
  }
  g.deck = shuffleInPlace(plain.concat(all.filter(isPower)), rng);
  g.discard = [];
  g.phase = 'memorize';
  g.round++;
  g.drawn = null;
  g.peek = null;
  g.botAt = null;
  g.idleSince = null;
  g.endReason = null;
  g.deadline = now + MEMO_SEC * 1000;
  g.fx.push({ k: 'deal' });
  log(g, `Round ${g.round}: everyone has ${hand === 3 ? 'three' : 'four'} cards. Remember them.`);
  maybeStartPlay(g, now);
}

function maybeStartPlay(g: Game, now: number) {
  if (g.phase !== 'memorize' || !g.seats.every(s => s.ready)) return;
  g.phase = 'play';
  g.cur = g.starter;
  log(g, `${g.seats[g.cur].name} goes first.`, g.cur);
  startTurn(g, now);
}

function startTurn(g: Game, now: number) {
  g.step = 'draw';
  g.drawn = null;
  g.peek = null;
  g.deadline = now + g.timerSec * 1000;
  g.botAt = g.seats[g.cur].bot ? now + botWait(g) : null;
}

function endTurn(g: Game, now: number) {
  g.drawn = null;
  g.peek = null;
  if (!g.deck.length) {
    g.phase = 'end';
    g.endReason = 'deck';
    g.lastActivity = now;
    g.deadline = null;
    g.botAt = null;
    g.fx.push({ k: 'end' });
    const best = Math.min(...g.seats.map(s => total(s.cards)));
    const won = g.seats.filter(s => total(s.cards) === best).map(s => s.name);
    log(g, `The draw pile is empty. ${won.join(' and ')} ${won.length > 1 ? 'tie' : 'wins'} with ${best}.`);
    return;
  }
  g.cur = (g.cur + 1) % g.seats.length;
  startTurn(g, now);
}

// ---- The moves a player can send ------------------------------------------------------------
// Returns an error message for the player, or null when the move was applied.
export function apply(g: Game, seat: number, m: Move, now: number, rng: Rng): string | null {
  if (g.phase === 'closed') return 'This room has closed. Create a new room.';
  const err = applyMove(g, seat, m, now, rng);
  if (err === null) {
    g.lastActivity = now;
    updateIdle(g, now);
  }
  return err;
}

function applyMove(g: Game, seat: number, m: Move, now: number, rng: Rng): string | null {
  const me = g.seats[seat];
  if (!me) return 'You are not seated at this table.';
  const host = seat === hostIndex(g);

  switch (m.t) {
    case 'leave':
      if (g.phase !== 'lobby') return 'You can only leave before the game starts.';
      log(g, `${me.name} left the table.`);
      g.seats.splice(seat, 1);
      return null;
    case 'gem':
      if (g.phase !== 'lobby') return 'Colours are chosen before the game.';
      if (!GEMS.includes(m.gem)) return 'Unknown colour.';
      if (g.seats.some((s, i) => i !== seat && s.gem === m.gem)) return 'Someone already has that colour.';
      me.gem = m.gem;
      return null;
    case 'timer':
      // Any time; a change applies from the next turn.
      if (!host) return 'Only the host can change the timer.';
      g.timerSec = Math.min(TIMER.max, Math.max(TIMER.min, Math.round(Number(m.sec) / TIMER.step) * TIMER.step || TIMER.default));
      return null;
    case 'kick': {
      if (!host) return 'Only the host can remove players.';
      const t = m.seat;
      if (!Number.isInteger(t) || t < 0 || t >= g.seats.length) return 'Pick a player.';
      if (t === seat) return 'You can’t remove yourself. Leave the table instead.';
      const them = g.seats[t];
      if (m.id && them.id !== m.id) return 'The table just changed. Try again.';
      if (g.phase === 'lobby') {
        g.seats.splice(t, 1);
        log(g, `${them.name} was removed by the host.`);
        return null;
      }
      if (them.kicked) return null;
      // Mid-game their cards stay on the table: a bot plays them out, and their seat pass stops working.
      them.kicked = true;
      them.bot = true;
      them.ready = true;
      them.connected = false;
      them.token = randomId(rng);
      if (g.game === 'teenpatti') {
        // Teen Patti: their cards are packed and they sit out the rest of the game.
        log(g, `${them.name} was removed by the host and sits out the rest of this game.`);
        tpRemoved(g, t, now);
        return null;
      }
      log(g, `${them.name} was removed by the host. A bot plays their cards for the rest of this game.`);
      if (g.phase === 'play' && g.cur === t) g.botAt = now + botWait(g);
      maybeStartPlay(g, now);
      return null;
    }
    case 'addBot':
      if (!host) return 'Only the host can add bots.';
      if (g.phase !== 'lobby') return 'Bots can only join before the game starts.';
      if (g.seats.length >= seatLimit(g)) return fullMsg(g);
      seatBot(g, rng);
      return null;
    case 'size': {
      // Up to 5 on any device, or a big table of up to 8 for laptops and desktops only.
      if (!host) return 'Only the host can change the table size.';
      if (g.phase !== 'lobby') return 'The table size is set before the game starts.';
      if (m.size !== 'small' && m.size !== 'big') return 'Unknown table size.';
      if (m.size === 'big') {
        const phones = g.seats.filter(s => !s.wide).map(s => s.name);
        if (phones.length) return `A big table needs everyone on a laptop or desktop. ${phones.join(' and ')} ${phones.length > 1 ? 'are' : 'is'} on a phone.`;
      } else if (g.seats.length > SEAT_LIMIT.small) {
        return `Up to 5 can sit at a normal table. Remove ${g.seats.length - SEAT_LIMIT.small} first.`;
      }
      g.size = m.size;
      return null;
    }
    case 'renameBot': {
      if (!host) return 'Only the host can rename bots.';
      const bot = g.seats[m.seat];
      if (!bot || bot.id !== m.id) return 'The table just changed. Try again.';
      if (!bot.robot) return 'You can only rename bots.';
      bot.name = cleanName(g, m.name, bot.name, m.seat);
      return null;
    }
    case 'endGame':
      if (!host) return 'Only the host can end the game.';
      if (g.phase !== 'memorize' && g.phase !== 'play') return 'There’s no game running.';
      if (g.game === 'teenpatti') {
        tpEnd(g, 'host', now);
        return null;
      }
      if (g.drawn) g.discard.push(g.drawn);
      g.phase = 'end';
      g.endReason = 'host';
      g.lastActivity = now;
      g.drawn = null;
      g.peek = null;
      g.deadline = null;
      g.botAt = null;
      g.fx.push({ k: 'end' });
      {
        const best = Math.min(...g.seats.map(s => total(s.cards)));
        const won = g.seats.filter(s => total(s.cards) === best).map(s => s.name);
        log(g, `${me.name} ended the game. ${won.join(' and ')} ${won.length > 1 ? 'tie' : 'wins'} with ${best}.`, seat);
      }
      return null;
    case 'game':
      if (!host) return 'Only the host can pick the game.';
      if (g.phase !== 'lobby') return 'The game is picked before the deal.';
      if (m.game !== 'charpati' && m.game !== 'teenpatti') return 'Unknown game.';
      g.game = m.game;
      return null;
    case 'rounds': {
      if (!host) return 'Only the host can set the number of rounds.';
      if (g.phase !== 'lobby' && g.phase !== 'end') return 'The rounds are set before the deal.';
      const n = Math.round(Number(m.n));
      if (!(n >= ROUNDS.min && n <= ROUNDS.max)) return `Pick ${ROUNDS.min} to ${ROUNDS.max} rounds.`;
      g.rounds = n;
      return null;
    }
    case 'start': {
      if (!host) return 'Only the host can start the game.';
      if (g.phase !== 'lobby') return 'The game has already started.';
      const min = minSeats(g.game);
      if (m.fill) while (g.seats.length < min) seatBot(g, rng);
      if (g.seats.length < min) return `You need at least ${min} players.`;
      if (g.game === 'teenpatti') {
        tpStart(g, now);
        return null;
      }
      g.starter = 0;
      deal(g, now, rng);
      return null;
    }
    case 'rematch':
      if (!host) return 'Only the host can start a new game.';
      if (g.phase !== 'end') return 'Finish this game first.';
      // Players the host removed don't come back for the next game.
      g.seats = g.seats.filter(s => !s.kicked);
      if (g.seats.length < minSeats(g.game)) {
        g.phase = 'lobby';
        g.endReason = null;
        g.deck = [];
        g.discard = [];
        g.tp = null;
        for (const s of g.seats) { s.cards = []; s.ready = !!s.robot; s.bot = !!s.robot; s.misses = 0; delete s.tp; }
        log(g, `Not enough players for a new game. Invite more friends, then start.`);
        return null;
      }
      if (g.game === 'teenpatti') {
        tpStart(g, now);
        return null;
      }
      g.starter = (g.starter + 1) % g.seats.length;
      deal(g, now, rng);
      return null;
    case 'takeBack':
      if (me.kicked) return 'The host removed you from this game.';
      if (!me.bot) return null;
      me.bot = false;
      me.misses = 0;
      log(g, `${me.name} is back and playing again.`, seat);
      if (g.phase === 'play' && (g.game === 'teenpatti' ? g.tp !== null && tpActor(g) === seat : g.cur === seat)) {
        g.botAt = null;
        g.deadline = now + g.timerSec * 1000;
      }
      return null;
    case 'arrange': {
      if (g.phase !== 'memorize' || me.ready) return 'You can only rearrange while memorising.';
      const { a, b } = m;
      if (![a, b].every(x => Number.isInteger(x) && x >= 0 && x < me.cards.length)) return 'Pick two of your cards.';
      [me.cards[a], me.cards[b]] = [me.cards[b], me.cards[a]];
      return null;
    }
    case 'ready':
      if (g.phase !== 'memorize') return null;
      me.ready = true;
      maybeStartPlay(g, now);
      return null;
  }

  // Everything below is a turn move.
  if (g.game === 'teenpatti') return tpMove(g, seat, m, now, rng);
  if (g.phase !== 'play') return 'The game isn’t being played right now.';
  if (g.cur !== seat) return 'It isn’t your turn.';
  if (me.bot) return 'A bot is playing your seat. Take it back first.';
  return turnMove(g, m, now, rng);
}

function otherSeat(g: Game, s: unknown) {
  return Number.isInteger(s) && (s as number) >= 0 && (s as number) < g.seats.length && s !== g.cur;
}

function turnMove(g: Game, m: Move, now: number, rng: Rng): string | null {
  const me = g.seats[g.cur], cur = g.cur;
  switch (m.t) {
    case 'draw': {
      if (g.step !== 'draw') return 'You already drew a card.';
      const c = g.deck.pop();
      if (!c) return 'The draw pile is empty.';
      g.drawn = c;
      me.misses = 0;
      if (isPower(c)) {
        g.step = ('p' + c.r) as Step;
        g.fx.push({ k: 'power', seat: cur, r: c.r });
        log(g, `${me.name} drew a ${c.r}: ${POWERS[c.r].name}!`, cur);
      } else {
        g.step = 'choose';
        g.fx.push({ k: 'draw', seat: cur });
      }
      return null;
    }
    case 'place': {
      if (g.step !== 'choose' || !g.drawn) return 'Draw a card first.';
      if (!Number.isInteger(m.i) || m.i < 0 || m.i >= me.cards.length) return 'Pick one of your cards.';
      const old = me.cards[m.i];
      me.cards[m.i] = g.drawn;
      g.discard.push(old);
      g.fx.push({ k: 'place', seat: cur, i: m.i });
      log(g, `${me.name} swapped the drawn card into card ${m.i + 1} and threw away ${label(old)}.`, cur);
      endTurn(g, now);
      return null;
    }
    case 'throw':
      if (g.step !== 'choose' || !g.drawn) return 'Draw a card first.';
      g.discard.push(g.drawn);
      g.fx.push({ k: 'throw', seat: cur });
      log(g, `${me.name} threw away ${label(g.drawn)}.`, cur);
      endTurn(g, now);
      return null;
    case 'swap7': {
      if (g.step !== 'p7') return 'That needs a 7.';
      if (!Number.isInteger(m.mine) || m.mine < 0 || m.mine >= me.cards.length || !otherSeat(g, m.seat) || !Number.isInteger(m.i) || m.i < 0 || m.i >= g.seats[m.seat].cards.length) return 'Pick one of your cards and one of another player’s.';
      const them = g.seats[m.seat];
      [me.cards[m.mine], them.cards[m.i]] = [them.cards[m.i], me.cards[m.mine]];
      g.discard.push(g.drawn!);
      g.fx.push({ k: 'swap', a: [cur, m.mine], b: [m.seat, m.i] }, { k: 'throw', seat: cur }); // then the 7 goes on the pile
      log(g, `${me.name} played a 7 and swapped their card ${m.mine + 1} with ${them.name}'s card ${m.i + 1}. Nobody looked.`, cur);
      endTurn(g, now);
      return null;
    }
    case 'shuffleQ': {
      if (g.step !== 'pQ') return 'That needs a Queen.';
      if (!otherSeat(g, m.seat)) return 'Pick another player.';
      const them = g.seats[m.seat];
      shuffleInPlace(them.cards, rng);
      g.discard.push(g.drawn!);
      g.fx.push({ k: 'shuffle', seat: m.seat }, { k: 'throw', seat: cur }); // then the Q goes on the pile
      log(g, `${me.name} played a Q and shuffled ${them.name}'s cards.`, cur);
      endTurn(g, now);
      return null;
    }
    case 'look':
      if (g.step !== 'pK') return 'That needs a King.';
      g.peek = { target: cur };
      return null;
    case 'peekJ':
      if (g.step !== 'pJ') return 'That needs a Jack.';
      if (g.peek) return 'You are already looking.';
      if (!otherSeat(g, m.seat)) return 'Pick another player.';
      g.peek = { target: m.seat };
      return null;
    case 'done': {
      if ((g.step !== 'pK' && g.step !== 'pJ') || !g.peek) return 'Nothing to finish.';
      const who = g.peek.target;
      g.discard.push(g.drawn!);
      g.fx.push({ k: 'throw', seat: cur });
      log(g, g.step === 'pK' ? `${me.name} played a K and looked at their own cards.` : `${me.name} played a J and looked at ${g.seats[who].name}'s cards.`, cur);
      endTurn(g, now);
      return null;
    }
  }
  return 'Unknown move.';
}

// ---- Time: turn timers and bots ------------------------------------------------------------
// Call whenever the clock passes nextWake(g). Returns true if anything changed.
export function tick(g: Game, now: number, rng: Rng): boolean {
  // Paused because nobody is playing: nothing moves, and the game ends if nobody comes back.
  if (inGame(g) && g.idleSince !== null) {
    if (now < g.idleSince + IDLE_END_MS) return false;
    endAbandoned(g, now);
    return true;
  }
  // A lobby or results screen that nobody has touched for 30 minutes closes.
  if (waiting(g)) {
    if (now < g.lastActivity + ROOM_IDLE_CLOSE_MS) return false;
    closeRoom(g);
    return true;
  }
  if (g.phase === 'memorize' && g.deadline !== null && now >= g.deadline) {
    for (const s of g.seats) s.ready = true;
    log(g, 'Time is up for memorising.');
    maybeStartPlay(g, now);
    return true;
  }
  if (g.phase !== 'play') return false;
  if (g.game === 'teenpatti') return g.tp ? tpTick(g, now, rng) : false;
  const me = g.seats[g.cur];
  if (me.bot) {
    if (g.botAt === null || now < g.botAt) return false;
    botAct(g, now, rng);
    if (g.phase === 'play' && g.seats[g.cur] === me && me.bot) g.botAt = now + BOT_DECIDE_MS; // same turn: a moment to think
    return true;
  }
  if (g.deadline === null || now < g.deadline) return false;
  // Out of time: the turn is skipped (a drawn card is thrown away), so the game never gets stuck.
  me.misses++;
  if (g.drawn) {
    g.discard.push(g.drawn);
    g.fx.push({ k: 'throw', seat: g.cur });
    log(g, `${me.name} ran out of time and threw away ${label(g.drawn)}.`, g.cur);
  } else {
    log(g, `${me.name} ran out of time.`, g.cur);
  }
  if (me.misses >= MISSES_FOR_BOT) {
    me.bot = true;
    log(g, `${me.name} missed ${MISSES_FOR_BOT} turns in a row, so a bot is playing for them.`, g.cur);
  }
  endTurn(g, now);
  updateIdle(g, now); // that may have been the last person still playing
  return true;
}

export function nextWake(g: Game): number | null {
  if (inGame(g) && g.idleSince !== null) return g.idleSince + IDLE_END_MS;
  if (waiting(g)) return g.lastActivity + ROOM_IDLE_CLOSE_MS;
  const times = [g.deadline, g.botAt].filter((x): x is number => x !== null);
  return times.length ? Math.min(...times) : null;
}

// A simple, fair bot: it remembers its own cards (as a careful player would) and plays sensibly.
function botAct(g: Game, now: number, rng: Rng) {
  const me = g.seats[g.cur];
  const others = g.seats.map((_, i) => i).filter(i => i !== g.cur);
  const pickOther = () => others[Math.floor(rng() * others.length)];
  const highest = () => me.cards.reduce((best, c, i) => (points(c) > points(me.cards[best]) ? i : best), 0);
  switch (g.step) {
    case 'draw':
      turnMove(g, { t: 'draw' }, now, rng);
      return;
    case 'choose': {
      const hi = highest();
      turnMove(g, points(g.drawn!) < points(me.cards[hi]) ? { t: 'place', i: hi } : { t: 'throw' }, now, rng);
      return;
    }
    case 'p7':
      { const seat = pickOther(); turnMove(g, { t: 'swap7', mine: highest(), seat, i: Math.floor(rng() * g.seats[seat].cards.length) }, now, rng); }
      return;
    case 'pQ':
      turnMove(g, { t: 'shuffleQ', seat: pickOther() }, now, rng);
      return;
    case 'pK':
      g.peek = { target: g.cur };
      turnMove(g, { t: 'done' }, now, rng);
      return;
    case 'pJ':
      g.peek = { target: pickOther() };
      turnMove(g, { t: 'done' }, now, rng);
      return;
  }
}

// ---- Teen Patti ----------------------------------------------------------------------------
// A game is many rounds, and chips carry over from one to the next. Each round the caller (the host
// first, then the last round's winner) picks the game, the jokers and the cards; everyone pays the
// boot; then players bet in turn until one is left, the last two go to a show, or nobody left can bet.
export type TpSeat = {
  chips: number;
  inHand: boolean; // dealt into this round
  seen: boolean; // has looked at their cards
  packed: boolean;
  allIn: boolean; // ran out of chips this round: stays in to the end but can't bet
  put: number; // chips in this round's pot (back to 0 once the pot is paid out)
  bets: number; // turns played this round
  knows: number[]; // seats whose cards they saw in a side show
  shown: boolean; // cards turned up for everyone at the end of the round
  won: number; // chips won when the round ended
};
export type TpStage = 'call' | 'bet' | 'side' | 'result' | 'vote';
export type TpState = {
  stage: TpStage;
  until: number; // the game runs to this round, then everyone votes and the host decides whether to play more
  votes: (boolean | null)[] | null; // during the vote: true = play more, false = stop, null = not voted
  caller: number; // calls (or called) this round; betting starts with the player after them
  call: TpCall; // this round's call, or the last one while the next is being called
  table: Card[]; // Three Jokers: the cards turned face up
  wild: Rank[]; // this round's joker ranks
  stake: number; // what a blind player pays to stay in; seen players pay double
  side: { from: number; to: number } | null; // a side show waiting for an answer
  last: { winners: number[]; how: 'pack' | 'show' | 'allin' } | null; // how the last round ended
};
export const RESULT_MS = 4500; // a round's result stays up this long before the next call
export const SHOW_MS = 7000; // longer when hands were turned up, so everyone can read them
const TP_BOT_MS = { min: 1600, max: 3000 };

const tpFresh = (chips: number): TpSeat => ({ chips, inHand: false, seen: false, packed: false, allIn: false, put: 0, bets: 0, knows: [], shown: false, won: 0 });
// Still in the game: not removed by the host, and has chips.
const tpCanPlay = (s: Seat) => !s.kicked && (s.tp?.chips ?? 0) > 0;
const tpLive = (g: Game) => g.seats.flatMap((s, i) => (s.tp?.inHand && !s.tp.packed ? [i] : []));
const tpBetting = (g: Game) => tpLive(g).filter(i => !g.seats[i].tp!.allIn);
const tpPot = (g: Game) => g.seats.reduce((a, s) => a + (s.tp?.put ?? 0), 0);
const tpBotWait = (g: Game) => TP_BOT_MS.min + ((g.round * 7 + Math.max(0, g.cur) * 3 + tpPot(g)) % 5) * ((TP_BOT_MS.max - TP_BOT_MS.min) / 4);
// Whose answer the room is waiting for (g.cur): the caller, the player whose turn it is, or the player
// asked for a side show. Nobody while a round's result is showing or everyone is voting.
export const tpActor = (g: Game): number | null => (!g.tp || g.phase !== 'play' || g.tp.stage === 'result' || g.tp.stage === 'vote' ? null : g.cur);
export const tpLeaders = (g: Game) => {
  const best = Math.max(0, ...g.seats.filter(s => !s.kicked).map(s => s.tp?.chips ?? 0));
  return g.seats.flatMap((s, i) => (!s.kicked && (s.tp?.chips ?? 0) === best ? [i] : []));
};

// Start the clock for whatever the room is waiting for. A bot's seat gets no turn timer, only its moment to think.
function tpClock(g: Game, now: number) {
  const tp = g.tp!;
  g.botAt = null;
  g.deadline = null;
  if (tp.stage === 'result') g.deadline = now + (tp.last?.how === 'pack' ? RESULT_MS : SHOW_MS);
  else if (tp.stage === 'vote') g.deadline = now + VOTE_SEC * 1000;
  else if (g.seats[g.cur]?.bot) g.botAt = now + tpBotWait(g);
  else g.deadline = now + g.timerSec * 1000;
}

function tpStart(g: Game, now: number) {
  for (const s of g.seats) {
    s.tp = tpFresh(START_CHIPS);
    s.cards = [];
    s.ready = true;
    s.misses = 0;
  }
  g.phase = 'play';
  g.round = 0;
  g.deck = [];
  g.discard = [];
  g.drawn = null;
  g.peek = null;
  g.idleSince = null;
  g.endReason = null;
  const until = g.rounds ?? ROUNDS.default;
  g.tp = { stage: 'call', until, votes: null, caller: 0, call: { ...FIRST_CALL }, table: [], wild: [], stake: BOOT, side: null, last: null };
  log(g, `Teen Patti: ${until} rounds. Everyone starts with ${fmt(START_CHIPS)} chips, and the boot is ${BOOT}.`);
  tpAskCall(g, Math.max(0, hostIndex(g)), now);
}

// `seat` (the last round's winner) calls the next round. A person always picks the game: if the
// winner is a bot, or out of the game, the host calls instead, or the next person who still has chips.
function tpAskCall(g: Game, seat: number, now: number) {
  const tp = g.tp!, n = g.seats.length;
  const person = (i: number) => tpCanPlay(g.seats[i]) && !g.seats[i].bot;
  let c = seat;
  if (!person(c)) {
    const from = hostIndex(g) >= 0 ? hostIndex(g) : seat;
    const next = Array.from({ length: n }, (_, k) => (from + k) % n).find(person);
    if (next !== undefined) c = next;
    else for (let k = 0; k < n && !tpCanPlay(g.seats[c]); k++) c = (c + 1) % n; // only bots left in the game
  }
  tp.stage = 'call';
  tp.caller = c;
  tp.side = null;
  g.cur = c;
  tpClock(g, now);
  log(g, `${g.seats[c].name} calls the ${g.round ? 'next' : 'first'} round.`, c);
}

function tpDeal(g: Game, call: TpCall, now: number, rng: Rng) {
  const tp = g.tp!, n = g.seats.length;
  const deck: Card[] = [];
  for (const s of SUITS) for (const r of RANKS) deck.push({ r, s });
  shuffleInPlace(deck, rng);
  // Three Jokers: cards go face up until three different ranks show.
  const table: Card[] = [];
  if (tpGame(call.game).jokers === 'faceup') while (new Set(table.map(c => c.r)).size < FACE_UP_JOKERS) table.push(deck.pop()!);
  for (const s of g.seats) {
    s.tp = { ...tpFresh(s.tp?.chips ?? 0), inHand: tpCanPlay(s) };
    s.cards = [];
  }
  // One card at a time round the table, starting after the caller.
  for (let k = 0; k < call.cards; k++) {
    for (let j = 1; j <= n; j++) {
      const s = g.seats[(tp.caller + j) % n];
      if (s.tp!.inHand) s.cards.push(deck.pop()!);
    }
  }
  g.deck = deck;
  tp.call = call;
  tp.table = table;
  tp.wild = wildRanks(call, table);
  tp.stake = BOOT;
  tp.side = null;
  tp.last = null;
  g.round++;
  g.fx.push({ k: 'deal' });
  g.seats.forEach((s, i) => { if (s.tp!.inHand) tpPay(g, i, Math.min(BOOT, s.tp!.chips), false); });
  g.fx.push({ k: 'boot' });
  const jokers = tp.wild.length ? ` Jokers: ${tp.wild.join(' ')}.` : '';
  log(g, `Round ${g.round}: ${callName(call)}.${jokers} Everyone pays the boot.`, tp.caller);
  tpNext(g, tp.caller, now);
}

function tpPay(g: Game, i: number, amount: number, bet = true) {
  const t = g.seats[i].tp!;
  t.chips -= amount;
  t.put += amount;
  if (t.chips <= 0) {
    t.chips = 0;
    t.allIn = true;
  }
  if (bet) {
    t.bets++;
    g.fx.push({ k: 'bet', seat: i, amount });
  }
}

// After a move: end the round if it's over, otherwise pass the turn to the next player still betting.
function tpNext(g: Game, from: number, now: number) {
  const tp = g.tp!, live = tpLive(g), betting = tpBetting(g);
  if (live.length <= 1) return tpSettle(g, live, 'pack', now);
  if (betting.length <= 1) return tpSettle(g, live, 'allin', now); // nobody left to bet against
  let i = from;
  do { i = (i + 1) % g.seats.length; } while (!betting.includes(i));
  tp.stage = 'bet';
  g.cur = i;
  tpClock(g, now);
}

// The round is over: turn up the hands still in (unless everyone else packed) and pay out the pot.
function tpSettle(g: Game, live: number[], how: 'pack' | 'show' | 'allin', now: number) {
  const tp = g.tp!, n = g.seats.length;
  const order = Array.from({ length: n }, (_, k) => (tp.caller + 1 + k) % n);
  const isLive = g.seats.map((_, i) => live.includes(i));
  const value = g.seats.map((s, i) => (isLive[i] && how !== 'pack' ? handValue(s.cards, tp.call, tp.wild) : 0));
  const won = settle(g.seats.map(s => s.tp?.put ?? 0), isLive, g.seats.map(s => !!s.tp?.allIn), value, order);
  if (how !== 'pack') {
    for (const i of live) g.seats[i].tp!.shown = true;
    g.fx.push({ k: 'show' });
  }
  g.seats.forEach((s, i) => {
    if (!s.tp) return;
    s.tp.won = won[i];
    s.tp.chips += won[i];
    s.tp.put = 0;
    if (won[i]) g.fx.push({ k: 'win', seat: i, amount: won[i] });
  });
  const best = Math.max(...live.map(i => value[i]));
  const winners = order.filter(i => isLive[i] && value[i] === best);
  tp.last = { winners, how };
  tp.stage = 'result';
  tp.side = null;
  g.cur = -1;
  tpClock(g, now);
  const names = winners.map(i => g.seats[i].name).join(' and ');
  if (how === 'pack') log(g, `${names} wins ${fmt(won[winners[0]])}: everyone else packed.`, winners[0]);
  else log(g, `${names} ${winners.length > 1 ? 'split the pot' : `wins ${fmt(won[winners[0]])}`} with ${describeHand(g.seats[winners[0]].cards, tp.call, tp.wild)}.`, winners[0]);
}

function tpAfterResult(g: Game, now: number) {
  const left = g.seats.filter(tpCanPlay);
  if (left.length <= 1) return tpEnd(g, 'chips', now);
  // Nobody with chips is played by a person any more: don't make everyone watch bots play each other.
  if (left.every(s => s.bot)) return tpEnd(g, 'bots', now);
  const tp = g.tp!;
  if (g.round >= (tp.until ?? ROUNDS.max)) return tpAskVote(g, now); // ?? : games saved before rounds existed
  tpAskCall(g, tp.last?.winners[0] ?? tp.caller, now);
}

// The planned rounds are done: everyone votes to play more or stop (bots always vote stop), and the
// host decides, seeing the votes.
function tpAskVote(g: Game, now: number) {
  const tp = g.tp!;
  tp.stage = 'vote';
  tp.votes = g.seats.map(s => (s.kicked ? null : s.bot ? false : null));
  g.cur = hostIndex(g);
  tpClock(g, now);
  log(g, `That was round ${g.round} of ${tp.until}. Vote: play more or stop? The host decides.`);
}

// Chips in a round that never finished go back to whoever put them in.
function tpRefund(g: Game) {
  for (const s of g.seats) {
    if (!s.tp) continue;
    s.tp.chips += s.tp.put;
    s.tp.put = 0;
  }
}

function tpEnd(g: Game, why: 'chips' | 'bots' | 'host' | 'rounds', now: number) {
  tpRefund(g);
  g.phase = 'end';
  g.endReason = why;
  g.lastActivity = now;
  g.deadline = null;
  g.botAt = null;
  g.idleSince = null;
  g.cur = -1;
  if (g.tp) g.tp.side = null;
  g.fx.push({ k: 'end' });
  const top = tpLeaders(g), names = top.map(i => g.seats[i].name).join(' and ');
  const most = `${names} ${top.length > 1 ? 'tie' : 'wins'} with ${fmt(g.seats[top[0]]?.tp?.chips ?? 0)} chips.`;
  if (why === 'chips') log(g, `${names} wins the game: nobody else has chips left.`, top[0] ?? null);
  else if (why === 'bots') log(g, `Only bots have chips left, so the game ends. ${most}`);
  else if (why === 'rounds') log(g, `The rounds are over. ${most}`);
  else log(g, `The host ended the game. ${most}`);
}

// The host removed a player mid-game: their cards are packed and they sit out from now on.
function tpRemoved(g: Game, i: number, now: number) {
  const tp = g.tp;
  if (!tp || g.phase !== 'play') return;
  if (tp.stage === 'vote') {
    if (tp.votes) tp.votes[i] = null;
    return;
  }
  if (tp.stage === 'call') {
    if (g.seats.filter(tpCanPlay).length <= 1) return tpEnd(g, 'chips', now);
    if (tp.caller === i) tpAskCall(g, (i + 1) % g.seats.length, now);
    return;
  }
  const st = g.seats[i].tp;
  if (tp.stage === 'result' || !st?.inHand || st.packed) return;
  st.packed = true;
  g.fx.push({ k: 'pack', seat: i });
  if (tp.stage === 'side' && tp.side && (tp.side.from === i || tp.side.to === i)) {
    const from = tp.side.from;
    tp.side = null;
    return tpNext(g, from, now);
  }
  if (g.cur === i) return tpNext(g, i, now);
  const live = tpLive(g);
  if (live.length <= 1) tpSettle(g, live, 'pack', now);
  else if (tpBetting(g).length <= 1) tpSettle(g, live, 'allin', now);
}

function tpCleanCall(g: Game, m: Extract<Move, { t: 'call' }>): TpCall | string {
  const game = TP_GAMES.find(x => x.id === m.game);
  if (!game) return 'Pick a game.';
  const players = Math.max(1, g.seats.filter(tpCanPlay).length);
  const most = Math.min(CARDS.max, Math.floor(43 / players)); // 9 cards stay back for turning up jokers
  const cards = Math.round(Number(m.cards ?? CARDS.default));
  if (!(cards >= CARDS.min && cards <= most)) return `Pick ${CARDS.min} to ${most} cards each.`;
  const target = Math.round(Number(m.target ?? TARGET.default));
  if (game.id === 'closest' && !(target >= TARGET.min && target <= TARGET.max)) return `Pick a target from ${TARGET.min} to ${TARGET.max}.`;
  const jokers: JokerPick = game.jokers === 'pick' && (m.jokers === 'even' || m.jokers === 'odd') ? m.jokers : 'none';
  return { game: game.id, jokers, cards, target: game.id === 'closest' ? target : TARGET.default };
}

function tpMove(g: Game, seat: number, m: Move, now: number, rng: Rng): string | null {
  const tp = g.tp, me = g.seats[seat], st = me.tp;
  if (!tp || g.phase !== 'play' || !st) return 'The game isn’t being played right now.';
  if (m.t === 'see') {
    // Any time in a round, even when it isn't your turn.
    if (tp.stage !== 'bet' && tp.stage !== 'side') return 'Wait for the cards to be dealt.';
    if (!st.inHand || st.packed) return 'You’re not in this round.';
    if (!st.seen) {
      st.seen = true;
      g.fx.push({ k: 'see', seat });
      log(g, `${me.name} looked at their cards.`, seat);
    }
    return null;
  }
  if (m.t === 'vote' || m.t === 'more') return tpVoteMove(g, seat, m, now);
  if (me.bot) return 'A bot is playing your seat. Take it back first.';
  if (m.t === 'call') {
    if (tp.stage !== 'call') return 'This round has already been called.';
    if (tp.caller !== seat) return `${g.seats[tp.caller].name} is calling this round.`;
    const call = tpCleanCall(g, m);
    if (typeof call === 'string') return call;
    me.misses = 0;
    tpDeal(g, call, now, rng);
    return null;
  }
  if (m.t === 'reply') {
    if (tp.stage !== 'side' || tp.side?.to !== seat) return 'Nobody asked you for a side show.';
    me.misses = 0;
    tpReply(g, m.accept === true, now);
    return null;
  }
  if (tp.stage !== 'bet') return tp.stage === 'call' ? 'Wait for this round to be called.' : 'Wait for your turn.';
  if (g.cur !== seat) return 'It isn’t your turn.';
  const err = tpBet(g, m, now);
  if (err === null) me.misses = 0;
  return err;
}

// After the planned rounds: anyone still at the table votes; the host adds rounds (or ends the game,
// with the usual End button).
function tpVoteMove(g: Game, seat: number, m: Extract<Move, { t: 'vote' | 'more' }>, now: number): string | null {
  const tp = g.tp!;
  if (tp.stage !== 'vote' || !tp.votes) return 'There’s no vote right now.';
  if (m.t === 'vote') {
    if (g.seats[seat].kicked) return 'The host removed you from this game.';
    tp.votes[seat] = m.more === true;
    return null;
  }
  if (seat !== hostIndex(g)) return 'Only the host decides whether to play more.';
  const n = Math.round(Number(m.n));
  if (!(n >= 1 && n <= ROUNDS.max)) return `Pick 1 to ${ROUNDS.max} more rounds.`;
  tp.until = g.round + n;
  tp.votes = null;
  log(g, `${g.seats[seat].name} added ${n} more round${n > 1 ? 's' : ''}. The game now runs to round ${tp.until}.`, seat);
  tpAskCall(g, tp.last?.winners[0] ?? tp.caller, now);
  return null;
}

// A betting move by the player whose turn it is.
function tpBet(g: Game, m: Move, now: number): string | null {
  const tp = g.tp!, i = g.cur, me = g.seats[i], st = me.tp!;
  const chaal = tp.stake * (st.seen ? 2 : 1), blind = st.seen ? '' : ' blind';
  switch (m.t) {
    case 'pack':
      st.packed = true;
      g.fx.push({ k: 'pack', seat: i });
      log(g, `${me.name} packed.`, i);
      tpNext(g, i, now);
      return null;
    case 'chaal': {
      const pay = Math.min(chaal, st.chips);
      tpPay(g, i, pay);
      log(g, pay < chaal ? `${me.name} is all in with ${fmt(pay)}.` : `${me.name} played chaal${blind}: ${fmt(pay)}.`, i);
      tpNext(g, i, now);
      return null;
    }
    case 'raise':
      if (tp.stake * 2 > STAKE_LIMIT) return `The chaal is at its limit (${fmt(STAKE_LIMIT)} blind, ${fmt(STAKE_LIMIT * 2)} seen). You can still chaal.`;
      if (st.chips < chaal * 2) return `You need ${fmt(chaal * 2)} chips to raise.`;
      tp.stake *= 2;
      tpPay(g, i, chaal * 2);
      log(g, `${me.name} raised${blind} to ${fmt(chaal * 2)}.`, i);
      tpNext(g, i, now);
      return null;
    case 'show': {
      const live = tpLive(g);
      if (live.length !== 2) return 'You can ask for a show when only two players are left.';
      const pay = Math.min(chaal, st.chips);
      tpPay(g, i, pay);
      log(g, `${me.name} paid ${fmt(pay)} for a show.`, i);
      tpSettle(g, live, 'show', now);
      return null;
    }
    case 'sideshow': {
      const to = tpSideTarget(g, i);
      if (typeof to === 'string') return to;
      if (st.chips < chaal) return `You need ${fmt(chaal)} chips for a side show.`;
      tpPay(g, i, chaal);
      tp.side = { from: i, to };
      tp.stage = 'side';
      g.cur = to;
      tpClock(g, now);
      log(g, `${me.name} paid ${fmt(chaal)} and asked ${g.seats[to].name} for a side show.`, i);
      return null;
    }
  }
  return 'Unknown move.';
}

// A side show goes to the player still betting just before you, and you must both have seen your cards.
function tpSideTarget(g: Game, i: number): number | string {
  if (!g.seats[i].tp!.seen) return 'Look at your cards first: only seen players can ask for a side show.';
  if (tpLive(g).length < 3) return 'With two players left, ask for a show instead.';
  const betting = tpBetting(g), n = g.seats.length;
  let j = i;
  do { j = (j - 1 + n) % n; } while (!betting.includes(j));
  if (j === i) return 'There’s nobody to ask.';
  if (!g.seats[j].tp!.seen) return `${g.seats[j].name} is blind. You can only ask a seen player for a side show.`;
  return j;
}

function tpReply(g: Game, accept: boolean, now: number, timedOut = false) {
  const tp = g.tp!, { from, to } = tp.side!;
  const a = g.seats[from], b = g.seats[to];
  tp.side = null;
  if (accept) {
    // Only these two see each other's cards. The lower hand packs; on equal hands, the one who asked.
    a.tp!.knows.push(to);
    b.tp!.knows.push(from);
    const lose = handValue(b.cards, tp.call, tp.wild) >= handValue(a.cards, tp.call, tp.wild) ? from : to;
    g.seats[lose].tp!.packed = true;
    g.fx.push({ k: 'side', a: from, b: to }, { k: 'pack', seat: lose });
    log(g, `${b.name} accepted the side show. ${g.seats[lose].name} had the lower hand and packed.`, to);
  } else {
    log(g, timedOut ? `${b.name} didn't answer, so there's no side show.` : `${b.name} refused the side show.`, to);
  }
  tpNext(g, from, now);
}

function tpTick(g: Game, now: number, rng: Rng): boolean {
  const tp = g.tp!;
  if (tp.stage === 'result') {
    if (g.deadline === null || now < g.deadline) return false;
    tpAfterResult(g, now);
    return true;
  }
  if (tp.stage === 'vote') {
    // The host never decided: the game ends, most chips wins.
    if (g.deadline === null || now < g.deadline) return false;
    tpEnd(g, 'rounds', now);
    return true;
  }
  const a = g.cur, me = g.seats[a];
  if (!me) return false;
  if (me.bot) {
    if (g.botAt === null) { tpClock(g, now); return true; } // became a bot mid-wait
    if (now < g.botAt) return false;
    tpBot(g, a, now, rng);
    return true;
  }
  if (g.deadline === null || now < g.deadline) return false;
  // Out of time. A bot takes over after too many misses (set first, so it plays the seat's next move).
  const takeover = ++me.misses >= MISSES_FOR_BOT;
  if (takeover) me.bot = true;
  if (tp.stage === 'call') {
    log(g, `${me.name} ran out of time, so the last call stands.`, a);
    tpDeal(g, tp.call, now, rng);
  } else if (tp.stage === 'side') {
    tpReply(g, false, now, true);
  } else {
    me.tp!.packed = true;
    g.fx.push({ k: 'pack', seat: a });
    log(g, `${me.name} ran out of time and packed.`, a);
    tpNext(g, a, now);
  }
  if (takeover) log(g, `${me.name} missed ${MISSES_FOR_BOT} turns in a row, so a bot is playing for them.`, a);
  updateIdle(g, now); // that may have been the last person still playing
  return true;
}

// A simple, fair bot: it knows only its own cards and what's face up, and judges its chances by dealing
// the other players random hands from the cards it can't see.
function tpBot(g: Game, a: number, now: number, rng: Rng) {
  const tp = g.tp!, me = g.seats[a], st = me.tp!;
  if (tp.stage === 'call') return tpDeal(g, tpBotCall(g, rng), now, rng);
  const others = tpLive(g).length - 1;
  const chance = () => winChance(me.cards, tp.call, tp.wild, tp.table, others, rng);
  if (tp.stage === 'side') return tpReply(g, chance() >= 0.5, now);
  // Blind for a turn or two while the stake is low, then look.
  if (!st.seen && (st.bets >= 1 + (a % 2) || tp.stake > 4 * BOOT)) {
    st.seen = true;
    g.fx.push({ k: 'see', seat: a });
    log(g, `${me.name} looked at their cards.`, a);
  }
  // A move that isn't allowed right now (say, a raise at the limit) becomes a chaal.
  const bet = (m: Move) => { if (tpBet(g, m, now) !== null) tpBet(g, { t: 'chaal' }, now); };
  if (!st.seen) return bet(rng() < 0.1 && tp.stake <= 2 * BOOT ? { t: 'raise' } : { t: 'chaal' });
  const p = chance(), chaal = tp.stake * 2, pot = tpPot(g);
  const dear = chaal * 4 > st.chips; // staying in costs a big part of what it has left
  if (others === 1 && p >= 0.55) return bet({ t: 'show' });
  if (p >= 0.85 && rng() < 0.6) return bet({ t: 'raise' });
  if ((p < 0.3 && p * (pot + chaal) < chaal) || (dear && p < 0.5)) return bet({ t: 'pack' });
  if (others >= 2 && p < 0.5 && rng() < 0.3) return bet({ t: 'sideshow' });
  if (others === 1 && p >= 0.45 && rng() < 0.5) return bet({ t: 'show' });
  bet({ t: 'chaal' });
}

function tpBotCall(g: Game, rng: Rng): TpCall {
  const game = TP_GAMES[Math.floor(rng() * TP_GAMES.length)];
  const picks: JokerPick[] = ['none', 'none', 'even', 'odd'];
  const players = Math.max(1, g.seats.filter(tpCanPlay).length);
  const cards = Math.min(rng() < 0.6 ? CARDS.default : CARDS.min + Math.floor(rng() * (CARDS.max - CARDS.min + 1)), Math.floor(43 / players));
  const targets = [21, 45, 99, 123, 555, 999].filter(t => t < 10 ** cards);
  return {
    game: game.id,
    jokers: game.jokers === 'pick' ? picks[Math.floor(rng() * picks.length)] : 'none',
    cards,
    target: game.id === 'closest' ? targets[Math.floor(rng() * targets.length)] : TARGET.default,
  };
}

// What a phone sees of a Teen Patti game. Cards are face up only to whoever may see them: your own once
// you've looked, the other side of a side show you were in, and everyone's at a show.
export type TpSeatView = {
  chips: number; put: number; inHand: boolean; seen: boolean; packed: boolean; allIn: boolean; won: number;
  out: boolean; // removed, or out of chips
  hand: string | null; // the hand's name, when you can see the cards
};
// Your options when it's your turn to bet, with what each costs.
export type TpYou = { chaal: number; allIn: boolean; raise: number | null; show: number | null; side: number | null; sideTo: number | null };
export type TpView = {
  stage: TpStage; until: number; votes: (boolean | null)[] | null;
  caller: number; call: TpCall; table: Card[]; wild: Rank[];
  stake: number; pot: number; boot: number;
  side: TpState['side']; last: TpState['last'];
  seats: TpSeatView[];
  you: TpYou | null;
};

function tpCanSee(g: Game, viewer: number | null, i: number) {
  const t = g.seats[i].tp;
  if (!t?.inHand) return false;
  if (t.shown) return true;
  if (viewer === null) return false;
  return viewer === i ? t.seen : !!g.seats[viewer]?.tp?.knows.includes(i);
}

function tpView(g: Game, you: number | null): TpView {
  const tp = g.tp!;
  const seats = g.seats.map((s, i): TpSeatView => {
    const t = s.tp ?? tpFresh(0);
    return {
      chips: t.chips, put: t.put, inHand: t.inHand, seen: t.seen, packed: t.packed, allIn: t.allIn, won: t.won,
      out: !!s.kicked || (t.chips === 0 && t.put === 0),
      hand: tpCanSee(g, you, i) && s.cards.length ? describeHand(s.cards, tp.call, tp.wild) : null,
    };
  });
  let mine: TpYou | null = null;
  if (you !== null && g.phase === 'play' && tp.stage === 'bet' && g.cur === you && !g.seats[you].bot) {
    const t = g.seats[you].tp!, chaal = tp.stake * (t.seen ? 2 : 1), side = tpSideTarget(g, you);
    mine = {
      chaal: Math.min(chaal, t.chips),
      allIn: t.chips <= chaal,
      raise: t.chips >= chaal * 2 && tp.stake * 2 <= STAKE_LIMIT ? chaal * 2 : null,
      show: tpLive(g).length === 2 ? Math.min(chaal, t.chips) : null,
      side: typeof side === 'number' && t.chips >= chaal ? chaal : null,
      sideTo: typeof side === 'number' ? side : null,
    };
  }
  return {
    stage: tp.stage, until: tp.until ?? ROUNDS.max, votes: tp.votes ? tp.votes.slice() : null, caller: tp.caller, call: { ...tp.call }, table: tp.table.map(c => ({ ...c })), wild: tp.wild.slice(),
    stake: tp.stake, pot: tpPot(g), boot: BOOT,
    side: tp.side ? { ...tp.side } : null, last: tp.last ? { ...tp.last, winners: tp.last.winners.slice() } : null,
    seats, you: mine,
  };
}

// ---- What one phone is allowed to see -----------------------------------------------------
export type SeatView = {
  id: string; name: string; gem: Gem; connected: boolean; bot: boolean; ready: boolean;
  kicked: boolean; // removed by the host; a bot is finishing their cards
  robot: boolean; // a bot the host added, not a person
  wide: boolean; // on a laptop or desktop
  cards: (Card | null)[]; // null = face down to you
  total: number | null; // only at the end
};
export type View = {
  phase: Game['phase'];
  game: GameKind;
  rounds: number; // Teen Patti: the rounds the host set before the deal
  tp: TpView | null; // Teen Patti only, from the deal on
  you: number | null; // your seat, or null when watching
  host: number;
  size: TableSize;
  limit: number; // how many can sit at this table
  seats: SeatView[];
  deckCount: number;
  discardTop: Card | null;
  cur: number;
  step: Step;
  hasDrawn: boolean;
  drawn: Card | null; // only the player whose turn it is sees the drawn card
  peek: { target: number } | null; // everyone knows who is looking at whose cards, not what they see
  timerSec: number;
  deadline: number | null;
  round: number;
  winners: number[] | null; // null while playing, and when a game ended because everyone left
  endReason: Game['endReason'];
  pausedUntil: number | null; // set while nobody is playing: the game ends at this time unless someone returns
  log: LogEntry[];
  fx: Fx[];
};

export function viewFor(g: Game, you: number | null): View {
  const end = g.phase === 'end', tp = g.game === 'teenpatti';
  const best = end && !tp ? Math.min(...g.seats.map(s => total(s.cards))) : 0;
  const seats: SeatView[] = g.seats.map((s, i) => {
    const mineWhileMemorising = g.phase === 'memorize' && you === i && !s.ready;
    const peeking = g.phase === 'play' && g.peek !== null && you === g.cur && g.peek.target === i;
    const show = tp ? tpCanSee(g, you, i) : end || mineWhileMemorising || peeking;
    return {
      id: s.id, name: s.name, gem: s.gem, connected: s.connected, bot: s.bot, ready: s.ready, kicked: !!s.kicked, robot: !!s.robot, wide: !!s.wide,
      cards: s.cards.map(c => (show ? { ...c } : null)),
      total: end && !tp ? total(s.cards) : null,
    };
  });
  const charpatiWinners = () => g.seats.map((s, i) => (total(s.cards) === best ? i : -1)).filter(i => i >= 0);
  return {
    phase: g.phase, game: g.game ?? 'charpati', rounds: g.rounds ?? ROUNDS.default, tp: tp && g.tp ? tpView(g, you) : null,
    you, host: hostIndex(g), size: g.size ?? 'small', limit: seatLimit(g), seats,
    deckCount: g.deck.length,
    discardTop: g.discard.length ? { ...g.discard[g.discard.length - 1] } : null,
    cur: g.cur, step: g.step,
    hasDrawn: g.drawn !== null,
    drawn: g.drawn && you === g.cur && g.phase === 'play' ? { ...g.drawn } : null,
    peek: g.peek ? { ...g.peek } : null,
    timerSec: g.timerSec, deadline: g.deadline, round: g.round,
    winners: end && g.endReason !== 'abandoned' ? (tp ? tpLeaders(g) : charpatiWinners()) : null,
    endReason: g.endReason,
    pausedUntil: inGame(g) && g.idleSince !== null ? g.idleSince + IDLE_END_MS : null,
    log: g.log.slice(-20),
    fx: g.fx.slice(),
  };
}
