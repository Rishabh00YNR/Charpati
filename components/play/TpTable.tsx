'use client';

// The Teen Patti table. Same stage, felt, seats and timer ring as Charpati, plus chips: everyone's
// chips and status (blind, seen, packed, all in), the pot and the jokers in the middle, your cards
// face down until you tap See, and buttons that show what each move costs. The caller picks each
// round (game, jokers, cards) in a panel over the table.

import { useEffect, useMemo, useState, type CSSProperties, type FormEvent, type ReactNode } from 'react';
import { CardFace } from '@/components/Card';
import type { Card } from '@/shared/engine';
import { CARDS, JOKER_PICKS, ROUNDS, STAKE_LIMIT, TARGET, TP_GAMES, fmt, tpGame, type JokerPick, type TpCall, type TpGameId } from '@/shared/teenpatti';
import { GEM_COLOR } from '@/lib/rooms';
import { hOf, type Box } from './layout';
import { Flights } from './motion';
import { At, face, personal, type TableProps } from './Table';
import { tpDesktopLayout, tpPhoneLayout } from './tpLayout';
import { useTpMotion } from './tpMotion';

const gameTitle = (c: TpCall) => (c.game === 'closest' ? `Closest to ${c.target}` : tpGame(c.game).name);
const Coin = ({ big = false }: { big?: boolean }) => <i className={`tp-coin${big ? '' : ' sm'}`} aria-hidden="true" />;
const ENDED: Record<string, string> = {
  chips: 'Nobody else has chips left.',
  bots: 'Only bots had chips left.',
  rounds: 'All the rounds are played. Most chips wins.',
  host: 'The host ended the game. Most chips wins.',
  abandoned: 'Everyone left, so the game ended.',
};

export default function TpTable({ code, view, send, now, fx, kind, onShare, onHostPanel }: TableProps) {
  const tp = view.tp!;
  const { seats, phase, you } = view;
  const n = seats.length, base = you ?? 0, me = you !== null ? seats[you] : null, mine = tp.seats[base];
  const isHost = you !== null && you === view.host && phase !== 'closed';
  const L = useMemo(() => (kind === 'desktop' ? tpDesktopLayout(n - 1, tp.call.cards) : tpPhoneLayout(n - 1, tp.call.cards)), [kind, n, tp.call.cards]);
  const desk = L.kind === 'desktop';
  const opp = useMemo(() => Array.from({ length: Math.max(0, n - 1) }, (_, k) => (base + 1 + k) % n), [n, base]);
  const gem = (s: number) => GEM_COLOR[seats[s]?.gem ?? 'topaz'];
  const nameOf = (p: number) => seats[p]?.name ?? '';
  const playing = phase === 'play';
  const actor = playing && tp.stage !== 'result' && tp.stage !== 'vote' ? view.cur : -1; // whose move the table is waiting for
  const voting = playing && tp.stage === 'vote';
  const myMove = you !== null && actor === you && !me?.bot;
  const secsLeft = view.deadline ? Math.max(0, Math.ceil((view.deadline - now) / 1000)) : null;
  const ringLeft = view.deadline ? Math.min(1, Math.max(0, (view.deadline - now) / (view.timerSec * 1000))) : 0;
  const wild = new Set(tp.wild);
  const roundWinners = new Set(playing && (tp.stage === 'result' || tp.stage === 'call') ? tp.last?.winners ?? [] : []);
  const gameWinners = new Set(view.winners ?? []);
  const last = view.log[view.log.length - 1];
  const lastMove = last ? personal(last.t, me?.name) : '';
  const lastGem = last && last.seat !== null && seats[last.seat] ? GEM_COLOR[seats[last.seat].gem] : 'var(--gold)';

  // The call panel opens by itself when it's your call; you can hide it to look at the table.
  const [callOpen, setCallOpen] = useState(true);
  const callKey = `${view.round}:${tp.stage}:${tp.caller}:${tp.until}`;
  useEffect(() => { setCallOpen(true); }, [callKey]);

  const tableBox = (i: number): Box | null => {
    const k = tp.table.length, cw = L.jokers.card;
    if (i >= k) return null;
    const step = k > 1 ? Math.min(cw + 4, (L.jokers.w - cw) / (k - 1)) : 0;
    return { x: L.jokers.x - (cw + step * (k - 1)) / 2 + i * step, y: L.jokers.y - hOf({ x: 0, y: 0, w: cw }) / 2 + 6, w: cw };
  };
  const cardBox = (s: number, i: number): Box | null => (s === base ? L.hand[i] : L.seats[opp.indexOf(s)]?.cards[i]) ?? null;
  const chipAt = (s: number) => (s === base ? L.me : L.seats[opp.indexOf(s)]?.av ?? null);
  const motion = useTpMotion({ view, fx, cardBox, chipAt, pot: { x: L.pot.x + L.pot.w / 2, y: L.pot.y + L.pot.h / 2 }, deck: L.deck, tableBox });
  const hidden = (k: string) => motion.hidden.has(k);

  const ring = (x: number, y: number, size: number) => (
    <span className={`pl-ring${secsLeft !== null && secsLeft <= 5 ? ' low' : ''}`} style={{ left: x, top: y, ['--rs' as string]: `${size + 14}px`, ['--left' as string]: ringLeft } as CSSProperties} />
  );
  const status = (i: number): [string, string] | null => {
    const s = seats[i], t = tp.seats[i];
    if (s.kicked) return ['REMOVED', 'away'];
    if (t.out) return ['OUT', 'away'];
    if (!s.connected && !s.bot) return ['AWAY', 'away'];
    if (!playing || !t.inHand || tp.stage === 'call') return null;
    if (t.packed) return ['PACKED', 'away'];
    if (t.allIn) return ['ALL IN', ''];
    return t.seen ? ['SEEN', ''] : ['BLIND', 'soft'];
  };
  const jokerMark = (c: Card | null) => (c && wild.has(c.r) ? <span className="tp-jk">JOKER</span> : null);

  // ---- The other players ----
  const seatEls = opp.map((p, k) => {
    const s = seats[p], t = tp.seats[p], spot = L.seats[k];
    if (!s || !spot) return null;
    const st = status(p), turn = actor === p;
    const won = roundWinners.has(p) || gameWinners.has(p);
    return (
      <div key={s.id}>
        <div className={`pl-mat${turn ? ' turn' : ''}${t.packed || t.out ? ' dim' : ''}`} style={{ left: spot.mat.x, top: spot.mat.y, width: spot.mat.w, height: spot.mat.h, ['--gem' as string]: gem(p) } as CSSProperties} />
        {turn && view.deadline && !s.bot && ring(spot.av.x, spot.av.y, spot.av.s)}
        <div className={['pl-av', !s.connected && !s.bot ? 'away' : '', won ? 'win' : ''].join(' ')} style={{ left: spot.av.x, top: spot.av.y, ['--s' as string]: `${spot.av.s}px`, ['--gem' as string]: gem(p) } as CSSProperties} aria-hidden="true">
          {s.name[0]?.toUpperCase()}
          {gameWinners.has(p) && <span className="pl-crown" />}
        </div>
        {tp.stage === 'result' && playing && t.won > 0 && <span className="tp-won" style={{ left: spot.av.x, top: spot.av.y - spot.av.s / 2 - 12 }}>+{fmt(t.won)}</span>}
        <span className={`tp-name ${spot.name.align}`} style={{ left: spot.name.x, top: spot.name.y }}>{s.name}{s.bot ? <small> · bot</small> : null}</span>
        <span className={`tp-info ${spot.info.align}`} style={{ left: spot.info.x, top: spot.info.y }}>
          <span><Coin />{fmt(t.chips)}</span>
          {st && <b className={`tp-st ${st[1]}`}>{st[0]}</b>}
        </span>
        {t.inHand && s.cards.map((c, i) => {
          const box = spot.cards[i];
          if (!box) return null;
          return (
            <At key={i} box={box} cls={t.packed ? 'packed' : ''} hide={hidden(`${p}:${i}`)} label={`${s.name}'s card ${i + 1}${c ? `: ${c.r}${c.s}` : ''}`}>
              {face(c, box.w)}
              {jokerMark(c)}
            </At>
          );
        })}
        {t.put > 0 && <span className="tp-put" style={{ left: spot.put.x, top: spot.put.y }}><Coin />{fmt(t.put)}</span>}
        {t.hand && t.inHand && <span className={`tp-hand${roundWinners.has(p) ? ' win' : ''}`} style={{ left: spot.hand.x, top: spot.hand.y }}>{t.hand}</span>}
      </div>
    );
  });

  // ---- Your cards ----
  const hand = seats[base];
  const canSee = you !== null && mine.inHand && !mine.seen && !mine.packed && playing && (tp.stage === 'bet' || tp.stage === 'side');
  const handEls = mine.inHand && hand.cards.map((c, i) => {
    const box = L.hand[i];
    if (!box) return null;
    return (
      <At key={i} box={box} cls={mine.packed ? 'packed' : ''} hide={hidden(`${base}:${i}`)}
        label={c ? `Your card ${i + 1}: ${c.r}${c.s}${wild.has(c.r) ? ', a joker' : ''}` : `Your card ${i + 1}, face down`}>
        {face(c, box.w)}
        {jokerMark(c)}
      </At>
    );
  });

  // ---- The middle of the table ----
  const centerBox = { left: L.center.x, top: L.center.y, width: L.center.w, height: L.center.h };
  let middle: ReactNode = null;
  if (playing && (tp.stage === 'bet' || tp.stage === 'side')) {
    middle = (
      <>
        <span className="tp-game" style={{ left: L.game.x, top: L.game.y }}>Round {view.round}/{tp.until} · {gameTitle(tp.call)} · {tp.call.cards} cards</span>
        <span className="tp-cap" style={{ left: L.jokers.x, top: L.pot.y }}>JOKERS</span>
        {tp.table.length
          ? tp.table.map((c, i) => {
            const box = tableBox(i)!;
            return <At key={i} box={box} hide={hidden(`t:${i}`)} label={`Face up: ${c.r}${c.s}, a joker`}><CardFace rank={c.r} suit={c.s} w={box.w} /></At>;
          })
          : <span className={`tp-ranks${tp.wild.length ? '' : ' none'}`} style={{ left: L.jokers.x, top: L.jokers.y - 6 }}>{tp.wild.length ? tp.wild.join(' ') : 'None'}</span>}
        <div className="tp-pot" style={{ left: L.pot.x, top: L.pot.y, width: L.pot.w, height: L.pot.h }} role="status" aria-label={`Pot: ${tp.pot} chips`}>
          <span className="cap">POT</span>
          <b><Coin big />{fmt(tp.pot)}</b>
        </div>
        <div className="tp-stake" style={{ left: L.stake.x, top: L.stake.y }}>
          <span className="cap">{tp.stake >= STAKE_LIMIT ? 'CHAAL · MAX' : 'CHAAL'}</span>
          <span>Blind <b>{fmt(tp.stake)}</b></span>
          <span>Seen <b>{fmt(tp.stake * 2)}</b></span>
        </div>
      </>
    );
  } else if (playing && tp.stage === 'result' && tp.last) {
    const w = tp.last.winners, first = w[0];
    const title = w.length > 1
      ? `${w.map(i => (i === you ? 'You' : nameOf(i))).join(' & ')} split the pot`
      : `${first === you ? 'You win' : `${nameOf(first)} wins`} ${fmt(tp.seats[first]?.won ?? 0)}`;
    const how = tp.last.how === 'pack' ? 'Everyone else packed.' : tp.call.game === 'closest' ? `Made ${tp.seats[first]?.hand ?? ''}` : `With ${tp.seats[first]?.hand ?? 'the best hand'}`;
    middle = (
      <div className="pl-center-box banner tp-banner" role="status" style={centerBox}>
        <b>{title}</b>
        <span>{how}</span>
        <small>Round {view.round} of {tp.until} · {gameTitle(tp.call)} · {tp.call.cards} cards</small>
      </div>
    );
  } else if (playing && tp.stage === 'call') {
    const caller = seats[tp.caller];
    middle = (
      <div className="pl-center-box tp-wait" role="status" style={centerBox}>
        {tp.caller === you
          ? <><b className="tp-big">Your call</b><span className="small">Round {view.round + 1} of {tp.until}: pick the game, the jokers and the cards.</span></>
          : <><span className="small">{caller?.name} is calling round {view.round + 1} of {tp.until}</span>{!caller?.bot && secsLeft !== null && <span className="count">{secsLeft}</span>}</>}
      </div>
    );
  } else if (voting) {
    const votes = tp.votes ?? [];
    middle = (
      <div className="pl-center-box tp-wait tp-vote" role="status" style={centerBox}>
        <b className="tp-big">Play more?</b>
        <span className="small">All {view.round} rounds are played. {nameOf(view.host)} decides{secsLeft !== null ? ` · ${secsLeft}s` : ''}.</span>
        <div className="tally">
          {seats.map((s, i) => (s.kicked || i === view.host ? null : (
            <span key={s.id} className={votes[i] === true ? 'yes' : votes[i] === false ? 'no' : ''}>
              {i === you ? 'You' : s.name} {votes[i] === true ? '· more' : votes[i] === false ? '· stop' : '· …'}
            </span>
          )))}
        </div>
      </div>
    );
  }

  // ---- The end of the game: everyone's chips ----
  let board: ReactNode = null;
  if (phase === 'end') {
    const ranked = seats.map((s, i) => ({ s, i, c: tp.seats[i].chips })).sort((a, b) => b.c - a.c);
    const top = view.winners ?? [];
    const names = top.map(i => (i === you ? 'You' : nameOf(i)));
    const title = !top.length ? 'Game over' : top.length > 1 ? `${names.join(' & ')} tie!` : top[0] === you ? 'You win!' : `${names[0]} wins!`;
    const why = ENDED[view.endReason ?? ''] ?? '';
    board = (
      <div className={`pl-board tp-board ${L.kind}`} role="status">
        <h3>{title}</h3>
        <p>{why}</p>
        <div className="grid">
          {ranked.map(({ s, i, c }, k) => (
            <div key={s.id} className={`row${gameWinners.has(i) ? ' best' : ''}`}>
              <span className="rk">{k + 1}</span>
              <span className="av" style={{ ['--gem' as string]: gem(i) } as CSSProperties}>{s.name[0]?.toUpperCase()}</span>
              <span className="nm">{i === you ? 'You' : s.name}{s.kicked ? ' (removed)' : ''}</span>
              <b className="tot"><Coin />{fmt(c)}</b>
            </div>
          ))}
        </div>
      </div>
    );
  }

  // ---- Your seat ----
  const plateChip = (() => {
    if (you === null) return <span className="pl-chip soft">WATCHING</span>;
    if (me?.bot) return <span className="pl-chip soft">BOT PLAYING</span>;
    if (myMove) {
      const what = tp.stage === 'call' ? 'YOUR CALL' : tp.stage === 'side' ? 'ANSWER' : 'YOUR TURN';
      return <span className={`pl-chip${secsLeft !== null && secsLeft <= 5 ? ' low' : ''}`}>{what}{secsLeft !== null ? ` · ${secsLeft}s` : ''}</span>;
    }
    const st = status(base);
    return st ? <span className="pl-chip soft">{st[0]}</span> : null;
  })();
  const plate = hand && (
    <div className="pl-plate tp-plate" style={{ left: L.plate.x, top: L.plate.y, width: L.plate.w }}>
      <span className="pl-av-wrap">
        {myMove && view.deadline && ring(18, 18, 36)}
        <span className={`pl-av${roundWinners.has(base) || gameWinners.has(base) ? ' win' : ''}`} style={{ ['--gem' as string]: gem(base) } as CSSProperties}>
          {hand.name[0]?.toUpperCase()}{gameWinners.has(base) && <span className="pl-crown" />}
        </span>
      </span>
      <span className="nm">
        {you === null ? `${hand.name}’s seat` : hand.name}
        <small><Coin />{fmt(mine.chips)}{mine.put > 0 ? ` · ${fmt(mine.put)} in the pot` : ''}</small>
      </span>
      {plateChip}
    </div>
  );

  // ---- What to do now ----
  const B = (text: string, onClick: () => void, opts: { ghost?: boolean; off?: boolean } = {}) =>
    <button type="button" className={`btn${opts.ghost ? ' ghost' : ''}`} onClick={onClick} disabled={opts.off}>{text}</button>;
  const Act = (label: string, amount: number | null, onClick: () => void, ghost = false) => (
    <button type="button" className={`btn tp-act${ghost ? ' ghost' : ''}`} onClick={onClick}>
      <span>{label}</span>
      {amount !== null && <small><Coin />{fmt(amount)}</small>}
    </button>
  );
  let msg: ReactNode = '', soft = false, btns: ReactNode = null, sub = '';
  if (you === null) {
    msg = 'This game has already started. You’re watching.';
    soft = true;
    sub = lastMove;
  } else if (view.pausedUntil) {
    const left = Math.max(0, Math.ceil((view.pausedUntil - now) / 1000));
    msg = `Paused: nobody is playing. The game ends in ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')} unless someone comes back.`;
    soft = true;
    if (me?.bot) btns = B('Take my seat back', () => send({ t: 'takeBack' }));
  } else if (phase === 'end') {
    if (isHost) { btns = B('Play again', () => send({ t: 'rematch' })); msg = 'Same table, everyone back to 1,000 chips.'; soft = true; }
    else { msg = `Waiting for ${nameOf(view.host) || 'the host'} to start a new game.`; soft = true; }
  } else if (voting) {
    const mineVote = tp.votes?.[you] ?? null;
    if (isHost) {
      msg = 'All the rounds are played. Play more rounds, or end the game?';
      if (!callOpen) btns = B('Decide', () => setCallOpen(true));
    } else {
      const host = nameOf(view.host);
      msg = mineVote === true ? `You voted to play more. ${host} decides.` : mineVote === false ? `You voted to stop. ${host} decides.` : `Vote: play more rounds, or stop? ${host} decides.`;
      btns = <>{Act('Stop', null, () => send({ t: 'vote', more: false }), mineVote !== false)}{Act('Play more', null, () => send({ t: 'vote', more: true }), mineVote === false)}</>;
    }
  } else if (me?.bot && !me.kicked) {
    msg = 'You missed a few turns, so a bot is playing for you.';
    btns = B('Take my seat back', () => send({ t: 'takeBack' }));
  } else if (tp.stage === 'call') {
    if (myMove) {
      msg = 'It’s your call: pick the game, the jokers and the cards.';
      if (!callOpen) btns = B('Call this round', () => setCallOpen(true));
    } else {
      msg = `${nameOf(tp.caller)} is calling the next round.`;
      soft = true;
      sub = lastMove;
    }
  } else if (tp.stage === 'result') {
    msg = 'The next round starts in a moment.';
    soft = true;
    sub = lastMove;
  } else if (mine.out || !mine.inHand) {
    msg = mine.out ? 'You’re out of chips. Watch until the next game.' : 'You’re sitting out this round.';
    soft = true;
    sub = lastMove;
  } else if (tp.stage === 'side' && tp.side) {
    const { from, to } = tp.side;
    if (to === you && !me?.bot) {
      msg = <><b>{nameOf(from)}</b> asks you for a side show. Accept and you see each other’s cards: the lower hand packs (equal hands: {nameOf(from)} packs).</>;
      btns = <>{Act('Refuse', null, () => send({ t: 'reply', accept: false }), true)}{Act('Accept', null, () => send({ t: 'reply', accept: true }))}</>;
    } else {
      msg = from === you ? `Waiting for ${nameOf(to)} to answer your side show…` : `${nameOf(from)} asked ${nameOf(to)} for a side show.`;
      soft = true;
    }
  } else if (mine.packed) {
    msg = 'You packed. Wait for the next round.';
    soft = true;
    sub = lastMove;
  } else if (mine.allIn) {
    msg = 'You’re all in. Your cards stay in until the end of the round.';
    soft = true;
    sub = lastMove;
  } else if (myMove && tp.you) {
    const y = tp.you;
    msg = mine.seen
      ? <>Your turn. Chaal costs <b>{fmt(y.chaal)}</b>{y.show !== null ? ', or ask for a show' : ''}.</>
      : <>Your turn, blind: chaal costs <b>{fmt(y.chaal)}</b>. Tap See to look first (then it costs double).</>;
    btns = (
      <>
        {Act('Pack', null, () => send({ t: 'pack' }), true)}
        {Act(y.allIn ? 'All in' : mine.seen ? 'Chaal' : 'Blind', y.chaal, () => send({ t: 'chaal' }))}
        {y.raise !== null && Act('Raise', y.raise, () => send({ t: 'raise' }))}
        {y.show !== null ? Act('Show', y.show, () => send({ t: 'show' })) : y.side !== null ? Act('Side show', y.side, () => send({ t: 'sideshow' })) : null}
      </>
    );
  } else {
    msg = `${nameOf(actor)}’s turn.`;
    soft = true;
    sub = lastMove;
  }
  const showTicker = desk && !!lastMove && playing;
  if (showTicker) sub = '';

  const felt = <div className="pl-felt" style={{ left: L.felt.x, top: L.felt.y, width: L.felt.w, height: L.felt.h, borderRadius: L.felt.radius, ['--rin' as string]: `${Math.max(8, L.felt.radius - 16)}px` } as CSSProperties} />;
  if (phase === 'closed') {
    return (
      <div className={`pl-table k-${L.kind}`}>
        {felt}
        <div className="pl-center-box banner" role="status" style={centerBox}>
          <b>Room closed</b>
          <span>Nobody played for 30 minutes, so this room closed.</span>
        </div>
        <div className="pl-btns" style={{ top: L.btnsY }}><a className="btn" href="/play">Make a new table</a></div>
      </div>
    );
  }

  return (
    <div className={`pl-table k-${L.kind} tp`}>
      <div className="pl-top">
        <span className="brand">Teen Patti</span>
        {showTicker && <div className="pl-ticker top" role="status"><i style={{ ['--gem' as string]: lastGem } as CSSProperties} /><span>{lastMove}</span></div>}
        <div className="pl-top-right">
          {isHost && <button type="button" className="pl-host-btn" onClick={onHostPanel} aria-label="Host controls">HOST</button>}
          <button type="button" className="pl-code" onClick={onShare} aria-label={`Room ${code}. Share the invite`}><small>ROOM</small>{code}</button>
        </div>
      </div>
      {felt}
      {seatEls}
      {middle}
      {handEls}
      {mine.inHand && mine.seen && mine.hand && <span className="tp-mine" style={{ left: L.handLabel.x, top: L.handLabel.y }}>{mine.hand}</span>}
      {canSee && <button type="button" className="tp-see" style={{ left: L.see.x, top: L.see.y }} onClick={() => send({ t: 'see' })}>See cards</button>}
      <Flights flights={motion.flights} landed={motion.landed} />
      {board}
      {view.pausedUntil && <div className="pl-status" role="status">PAUSED</div>}
      {plate}
      <div className="pl-bar" style={{ top: L.barY }} aria-live="polite">
        <p className={soft ? 'soft' : ''}>{msg}</p>
        {sub && <small className="sub">{sub}</small>}
      </div>
      {btns && <div className="pl-btns" style={{ top: L.btnsY }}>{btns}</div>}
      {playing && tp.stage === 'call' && myMove && callOpen && (
        <CallSheet key={callKey} last={tp.call} round={view.round + 1} players={tp.seats.filter((t, i) => !t.out && !seats[i].kicked).length} secs={secsLeft}
          onDeal={c => send({ t: 'call', ...c })} onHide={() => setCallOpen(false)} />
      )}
      {voting && isHost && callOpen && (
        <MoreSheet key={callKey} names={seats.map((s, i) => (s.kicked || i === view.host ? null : s.name))} votes={tp.votes ?? []} secs={secsLeft}
          onMore={n => send({ t: 'more', n })} onEnd={() => send({ t: 'endGame' })} onHide={() => setCallOpen(false)} />
      )}
    </div>
  );
}

// ---- The host, after the planned rounds: play more (any number), or end the game ----
function MoreSheet({ names, votes, secs, onMore, onEnd, onHide }: {
  names: (string | null)[]; votes: (boolean | null)[]; secs: number | null; onMore: (n: number) => void; onEnd: () => void; onHide: () => void;
}) {
  const [more, setMore] = useState('5');
  const n = Math.round(Number(more));
  const ok = n >= 1 && n <= ROUNDS.max;
  const yes = votes.filter(v => v === true).length, no = votes.filter(v => v === false).length;
  const waiting = names.filter((nm, i) => nm !== null && votes[i] === null).length;
  return (
    <>
      <div className="pl-sheet-bg" onClick={onHide} />
      <form className="pl-sheet tp-call" role="dialog" aria-modal="true" aria-labelledby="more-h" onSubmit={e => { e.preventDefault(); if (ok) onMore(n); }}>
        <div className="hd">
          <h2 id="more-h">Play more rounds?</h2>
          <span className="cnt">{secs !== null ? `${secs}s` : ''}</span>
          <button type="button" className="fl-textbtn" onClick={onHide}>See the table</button>
        </div>
        <p className="fixed">{yes} want more, {no} want to stop{waiting ? `, ${waiting} still voting` : ''}. Bots always vote stop.</p>
        <div className="tp-tally">
          {names.map((nm, i) => (nm === null ? null : (
            <span key={i} className={votes[i] === true ? 'yes' : votes[i] === false ? 'no' : ''}>{nm} · {votes[i] === true ? 'more' : votes[i] === false ? 'stop' : '…'}</span>
          )))}
        </div>
        <label className="cap" htmlFor="tp-more">HOW MANY MORE ROUNDS?</label>
        <div className="tp-target">
          <input id="tp-more" className="fl-input" inputMode="numeric" value={more} onChange={e => setMore(e.target.value.replace(/\D/g, '').slice(0, 3))} aria-invalid={!ok} />
          {[1, 3, 5, 10, 20].map(x => (
            <button key={x} type="button" className={n === x ? 'on' : ''} onClick={() => setMore(String(x))}>{x}</button>
          ))}
        </div>
        {!ok && <p className="err">Pick 1 to {ROUNDS.max} rounds.</p>}
        <div className="tp-two">
          <button type="button" className="btn ghost big" onClick={onEnd}>End the game</button>
          <button type="submit" className="btn big" disabled={!ok}>Play {ok ? n : ''} more</button>
        </div>
        {secs !== null && <p className="note">If you don’t decide in time, the game ends and most chips wins.</p>}
      </form>
    </>
  );
}

// ---- The caller picks this round: the game, then the jokers, then the cards ----
function CallSheet({ last, round, players, secs, onDeal, onHide }: {
  last: TpCall; round: number; players: number; secs: number | null; onDeal: (c: TpCall) => void; onHide: () => void;
}) {
  const [game, setGame] = useState<TpGameId>(last.game);
  const [jokers, setJokers] = useState<JokerPick>(last.jokers);
  const [cards, setCards] = useState(last.cards);
  const [target, setTarget] = useState(String(last.target));
  const g = tpGame(game);
  const most = Math.min(CARDS.max, Math.floor(43 / Math.max(1, players)));
  const maxTarget = Math.min(TARGET.max, 10 ** cards - 1);
  const t = Math.round(Number(target));
  const targetOk = t >= TARGET.min && t <= maxTarget;
  const counts = Array.from({ length: CARDS.max - CARDS.min + 1 }, (_, i) => CARDS.min + i);
  const fixed = g.jokers === 'faceup' ? '3 cards go face up on the table. Every card of their ranks is a joker.' : g.jokers === 'pick' ? '' : `Every ${g.jokers.join(', ')} is a joker.`;

  function deal(e: FormEvent) {
    e.preventDefault();
    if (game === 'closest' && !targetOk) return;
    onDeal({ game, jokers: g.jokers === 'pick' ? jokers : 'none', cards: Math.min(cards, most), target: game === 'closest' ? t : last.target });
  }

  return (
    <>
      <div className="pl-sheet-bg" onClick={onHide} />
      <form className="pl-sheet tp-call" role="dialog" aria-modal="true" aria-labelledby="call-h" onSubmit={deal}>
        <div className="hd">
          <h2 id="call-h">Call round {round}</h2>
          <span className="cnt">{secs !== null ? `${secs}s` : ''}</span>
          <button type="button" className="fl-textbtn" onClick={onHide}>See the table</button>
        </div>
        <span className="cap">1 · GAME</span>
        <div className="tp-games" role="radiogroup" aria-label="Game">
          {TP_GAMES.map(x => (
            <button key={x.id} type="button" role="radio" aria-checked={x.id === game} className={x.id === game ? 'on' : ''} onClick={() => setGame(x.id)}>
              <b>{x.name}</b><small>{x.text}</small>
            </button>
          ))}
        </div>
        <span className="cap">2 · JOKERS</span>
        {g.jokers === 'pick'
          ? (
            <div className="fl-seg tp-seg" role="radiogroup" aria-label="Jokers">
              {(Object.keys(JOKER_PICKS) as JokerPick[]).map(j => (
                <button key={j} type="button" role="radio" aria-checked={jokers === j} className={jokers === j ? 'on' : ''} onClick={() => setJokers(j)}>
                  <b>{JOKER_PICKS[j].name}</b><small>{JOKER_PICKS[j].ranks.join(' ') || 'No wild cards'}</small>
                </button>
              ))}
            </div>
          )
          : <p className="fixed">{fixed}</p>}
        {game === 'closest' && (
          <>
            <label className="cap" htmlFor="tp-target">TARGET NUMBER</label>
            <div className="tp-target">
              <input id="tp-target" className="fl-input" inputMode="numeric" value={target} onChange={e => setTarget(e.target.value.replace(/\D/g, '').slice(0, 3))} aria-invalid={!targetOk} />
              {[21, 45, 99, 555, 999].filter(x => x <= maxTarget).map(x => (
                <button key={x} type="button" className={t === x ? 'on' : ''} onClick={() => setTarget(String(x))}>{x}</button>
              ))}
            </div>
            {!targetOk && <p className="err">Pick a number from {TARGET.min} to {maxTarget}.</p>}
          </>
        )}
        <span className="cap">3 · CARDS EACH</span>
        <div className="fl-seg tp-seg" role="radiogroup" aria-label="Cards each">
          {counts.map(c => (
            <button key={c} type="button" role="radio" aria-checked={cards === c} className={cards === c ? 'on' : ''} disabled={c > most} onClick={() => setCards(c)}>
              <b>{c}</b><small>{c === 2 ? 'cards' : c === 3 ? 'normal' : 'best 3'}</small>
            </button>
          ))}
        </div>
        <button type="submit" className="btn big" disabled={game === 'closest' && !targetOk}>
          Deal: {game === 'closest' ? `Closest to ${targetOk ? t : '…'}` : g.name}, {Math.min(cards, most)} cards
        </button>
      </form>
    </>
  );
}
