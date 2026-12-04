// Teen Patti over the network: node server/test/teenpatti.check.mjs [host]
// Two phones and a bot play several rounds against a running room server. Checks that nobody sees
// cards they shouldn't, that chips add up, that a phone that drops gets its seat back, and that the
// host can end the game and start a new one.
const HOST = process.argv[2] || 'ws://127.0.0.1:1999';
const code = Array.from({ length: 5 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[Math.floor(Math.random() * 32)]).join('');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const fail = msg => { console.error('FAIL:', msg); process.exit(1); };
async function until(test, what, ms = 15000) { const end = Date.now() + ms; while (Date.now() < end) { if (test()) return; await sleep(30); } fail(`timed out waiting for: ${what}`); }

function phone(name) {
  const p = { name, view: null, token: null, errors: [], updates: 0 };
  p.open = token => new Promise(res => {
    p.ws = new WebSocket(`${HOST}/parties/room/${code}${token ? `?token=${token}` : ''}`);
    p.ws.onmessage = e => {
      const m = JSON.parse(e.data);
      if (m.t === 'view') { p.view = m.view; p.updates++; check(p); }
      if (m.t === 'seat') p.token = m.token;
      if (m.t === 'error') p.errors.push(m.msg);
    };
    p.ws.onopen = () => res();
  });
  p.send = m => p.ws.send(JSON.stringify(m));
  return p;
}

// Every view any phone gets: hidden cards stay hidden and chips add up. Mid-round, your own cards are
// face up only once you've looked, and a watcher sees none (a show at the end turns hands up for everyone).
let total = null;
function check(p) {
  const v = p.view, tp = v.tp;
  if (!tp) return;
  const midRound = v.phase === 'play' && (tp.stage === 'bet' || tp.stage === 'side');
  v.seats.forEach((s, i) => {
    const up = s.cards.some(Boolean);
    if (midRound && v.you === i && up && !tp.seats[i].seen) fail(`${p.name} sees their own cards before looking`);
    if (midRound && v.you === null && up) fail(`${p.name} (watching) sees seat ${i}'s cards mid-round`);
  });
  const sum = tp.seats.reduce((a, t) => a + t.chips + t.put, 0);
  if (total === null) total = sum;
  if (sum !== total) fail(`${p.name}: chips ${sum} != ${total}`);
}

const ritesh = phone('Ritesh'), chirag = phone('Chirag');
await ritesh.open(); ritesh.send({ t: 'join', name: 'Ritesh' });
await until(() => ritesh.token && ritesh.view?.you === 0, 'host seated');
ritesh.send({ t: 'game', game: 'teenpatti' });
ritesh.send({ t: 'addBot' });
await until(() => ritesh.view.game === 'teenpatti' && ritesh.view.seats.length === 2, 'game picked and bot seated');
await chirag.open(); chirag.send({ t: 'join', name: 'Chirag' });
await until(() => chirag.token && chirag.view?.you === 2, 'Chirag seated');
chirag.send({ t: 'game', game: 'charpati' });
await until(() => chirag.errors.length, 'a guest cannot change the game');
ritesh.send({ t: 'start' });
await until(() => ritesh.view.phase === 'play' && ritesh.view.tp?.stage === 'call', 'first call');
if (ritesh.view.tp.caller !== 0) fail('the host calls the first round');
chirag.send({ t: 'call', game: 'normal', cards: 3 });
await until(() => chirag.errors.length > 1, 'only the caller calls');
ritesh.send({ t: 'call', game: 'ak47', cards: 3 });
await until(() => ritesh.view.tp.stage === 'bet' && ritesh.view.round === 1, 'AK47 dealt');
if (ritesh.view.tp.wild.join() !== 'A,K,4,7' || ritesh.view.tp.pot !== 30) fail('AK47 jokers and the boot');

const watcher = phone('Watcher');
await watcher.open();
await until(() => watcher.view, 'watcher view');

const phones = [ritesh, chirag];
let rounds = 0, dropped = false, acted = '', voted = false;
const deadline = Date.now() + 4 * 60_000;
while (rounds < 6 && Date.now() < deadline) {
  const v = ritesh.view, tp = v.tp;
  if (v.phase !== 'play') break;
  const p = phones.find(x => x.view.you === v.cur);
  const key = `${v.round}:${tp.stage}:${v.cur}:${tp.pot}:${tp.side?.to ?? ''}`;
  if (!p || key === acted) { await sleep(40); continue; }
  acted = key;
  if (tp.stage === 'call') {
    rounds++;
    const games = ['normal', 'three', 'closest', 'ak47', 'love1947'];
    p.send({ t: 'call', game: games[rounds % 5], jokers: rounds % 2 ? 'odd' : 'none', cards: 2 + (rounds % 4), target: 45 });
  } else if (tp.stage === 'vote') {
    // The planned rounds (5 by default) are done: Chirag votes, the bot has voted stop, the host adds 3.
    chirag.send({ t: 'vote', more: true });
    await until(() => ritesh.view.tp.votes?.[2] === true, 'Chirag voted');
    if (ritesh.view.tp.votes[1] !== false) fail('the bot did not vote stop');
    chirag.send({ t: 'more', n: 9 });
    await until(() => chirag.errors.some(e => /Only the host/.test(e)), 'a guest cannot add rounds');
    ritesh.send({ t: 'more', n: 3 });
    await until(() => ritesh.view.tp.stage === 'call' && ritesh.view.tp.until === ritesh.view.round + 3, 'three more rounds');
    voted = true;
  } else if (tp.stage === 'side') {
    p.send({ t: 'reply', accept: rounds % 2 === 0 });
  } else if (tp.stage === 'bet') {
    const mine = p.view.tp.you;
    if (!mine) { acted = ''; await sleep(40); continue; }
    // Look first: then only your own cards are face up to you.
    if (!p.view.tp.seats[p.view.you].seen) {
      p.send({ t: 'see' });
      await until(() => p.view.tp.seats[p.view.you].seen, 'saw cards');
      if (!p.view.seats[p.view.you].cards.every(Boolean)) fail(`${p.name} looked but can't see their cards`);
      const other = phones.find(x => x !== p);
      if (other.view.seats[p.view.you].cards.some(Boolean)) fail(`${other.name} sees ${p.name}'s cards`);
      if (watcher.view.seats.some(s => s.cards.some(Boolean)) && watcher.view.tp.stage === 'bet') fail('the watcher sees cards');
    }
    const y = p.view.tp.you ?? mine;
    const deep = p.view.tp.seats[p.view.you].put > 300; // don't let one round bust both phones and end the game
    p.send(y.show !== null ? { t: 'show' } : deep ? { t: 'pack' } : y.side !== null && rounds % 2 ? { t: 'sideshow' } : y.raise !== null && v.tp.stake < 40 ? { t: 'raise' } : { t: 'chaal' });
  }
  // A phone locks mid-round and comes back: same seat, same chips.
  if (rounds === 2 && !dropped && tp.stage === 'bet') {
    dropped = true;
    const seat = chirag.view.you, chips = chirag.view.tp.seats[seat].chips;
    chirag.ws.close();
    await until(() => ritesh.view.seats[seat].connected === false, 'drop noticed');
    chirag.view = null;
    await chirag.open(chirag.token);
    await until(() => chirag.view, 'rejoined');
    if (chirag.view.you !== seat || chirag.view.tp.seats[seat].chips > chips) fail('rejoined a different seat');
    acted = '';
  }
  await sleep(40);
}
if (rounds < 6) fail(`only ${rounds} rounds played (phase ${ritesh.view.phase}, stage ${ritesh.view.tp?.stage}, round ${ritesh.view.round}, cur ${ritesh.view.cur}). Last moves: ${ritesh.view.log.slice(-6).map(l => l.t).join(' | ')}`);
if (!voted) fail('no vote after the planned rounds');
const shown = ritesh.view.log.filter(l => /with|packed|split/.test(l.t)).length;

ritesh.send({ t: 'endGame' });
await until(() => phones.every(p => p.view.phase === 'end') && ritesh.view.winners?.length, 'host ended the game');
const most = Math.max(...ritesh.view.tp.seats.map(t => t.chips));
if (ritesh.view.winners.some(i => ritesh.view.tp.seats[i].chips !== most)) fail('winner does not have the most chips');
ritesh.send({ t: 'rematch' });
await until(() => ritesh.view.phase === 'play' && ritesh.view.tp.stage === 'call' && ritesh.view.tp.seats.every(t => t.chips === 1000), 'new game, everyone back to 1,000');

console.log(`Teen Patti online check passed: room ${code}, ${rounds} rounds (${shown} results logged), vote and 3 more rounds OK, privacy OK, reconnect OK, watcher OK, end and new game OK.`);
[ritesh, chirag, watcher].forEach(p => p.ws.close());
process.exit(0);
