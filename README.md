# Charpati

Four cards. Hidden. Lowest total wins. This repo holds the playable game and its one-page coming-soon website. Online rooms can also play Teen Patti (see below).

## Website

One-page showcase for Charpati, ending in "Coming soon". Next.js (App Router), no other dependencies.

```bash
npm install
npm run dev     # http://localhost:3100
npm run build   # production build
npm start       # serve the build on http://localhost:3100
```

- `app/page.tsx`: every section of the page, top to bottom
- `app/globals.css`: colours, type and motion (same purple, gold and card style as the game)
- `components/PeekGame.tsx`: the "one-look test" mini-game (peek, watch three swaps, find your lowest card)
- `components/TablePhone.tsx`: a still of the real table screen inside a phone
- `components/ShareButton.tsx`: shares the page, or copies the link where sharing isn't available
- `public/cards/`: the card artwork (SVG)

To put it online, import this repo in Vercel. No settings or environment variables are needed.

## Online rooms (`/play`)

Friends each play on their own phone: create a room, share the code or link, and play at the same table.

- `shared/engine.ts`: the rules, run only on the room server. It holds the deck and every hand, checks every move, runs the turn timer (the host sets 15–120 s), and hands a seat to a bot after 3 missed turns. `viewFor()` builds what one player may see; hidden cards never leave the server.
- `server/`: the room server, one Cloudflare Durable Object per room code (PartyServer). Live at `charpati-rooms.charpati-rooms.workers.dev`.
- `app/play/`, `components/play/`, `lib/rooms.ts`: the create/join page and the room screen.

```bash
node shared/engine.check.mjs                    # stress-test the rules (hundreds of random games)
cd server && npm install && npm run dev         # local room server on 127.0.0.1:1999
node server/test/online.check.mjs               # full game over the network against the local server
cd server && npm run deploy                     # deploy the room server (needs `npx wrangler login` once)
```

The website talks to the live room server in production and to the local one during `npm run dev`; `NEXT_PUBLIC_ROOMS_HOST` overrides both.

## Teen Patti

A room plays Charpati or Teen Patti: pick it on the Play screen, or the host picks it on the Start step. 2 to 8 players, 1,000 chips each, a 10-chip boot every round. Each round the caller (the host first, then the last round's winner) picks the game, then the jokers, then 2 to 5 cards each:

- **Normal**: Teen Patti as usual; the caller can make all even (2 4 6 8 10) or all odd (A 3 5 7 9) cards jokers.
- **Three Jokers**: 3 cards go face up; every card of their ranks is a joker.
- **Closest**: the caller sets a target (say 45); players make the nearest number from their cards as digits (A = 1, 10/J/Q/K = 0). Jokers as in Normal.
- **AK47**: every A, K, 4 and 7 is a joker. **1947 Love Story**: every A, 9, 4 and 7.

Then the usual betting: blind or seen, chaal, raise (the stake doubles, up to 8 boots), pack, show when two are left, side show with the player before you. All-in players can only win what they matched (side pots).

The host sets how many rounds to play (at least 5). After the last one everyone votes play more or stop (bots vote stop), and the host adds any number of rounds or ends the game. If a bot wins a round, the host calls the next game, so a person always picks it.

- `shared/teenpatti.ts`: the games, hand ranking (jokers, best three of four or five, two-card hands), Closest, splitting the pot, and the bots' sense of their chances. Pure functions; phones use them too.
- `shared/engine.ts`: the round itself (calling, boot, betting, show, side show, timers, bots), next to Charpati's rules. `viewFor()` hides every card a player may not see.
- `components/play/TpTable.tsx` (with `tpLayout.ts` and `tpMotion.tsx`): the table, the caller's panel, results and the final standings.

```bash
node shared/teenpatti.check.mjs            # hands against brute force, side pots, hundreds of random games
node server/test/teenpatti.check.mjs       # two phones and a bot over the network (local room server running)
```

Deploy the room server before the website: an older room server ignores the game choice and deals Charpati.

## Game (pass-the-phone)

`game/index.html` is the original one-phone version: one self-contained HTML file. It isn't part of the website build; open it directly in a browser.
