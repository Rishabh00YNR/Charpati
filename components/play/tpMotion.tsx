'use client';

// Teen Patti movement: cards dealt round the table from the middle, chips sliding into the pot and on
// to the winner, and cards turning over where they lie once you may see them (you looked, you were in a
// side show, or a show turned them up). Built on the same flying cards as Charpati (motion.tsx).

import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { Fx, View } from '@/shared/engine';
import type { Box } from './layout';
import type { Face, Flight } from './motion';

const BACK: Face = { back: true };
const CHIP: Face = { chip: true };
type Pt = { x: number; y: number };
const coin = (p: Pt): Box => ({ x: p.x - 11, y: p.y - 15, w: 22 }); // a chip centred on p

type Ctx = {
  view: View;
  fx: { list: Fx[]; key: number };
  cardBox: (seat: number, i: number) => Box | null;
  chipAt: (seat: number) => Pt | null; // where a player's chips come from and go to
  pot: Pt;
  deck: Box;
  tableBox: (i: number) => Box | null; // Three Jokers: the cards turned face up
};

export function useTpMotion(ctx: Ctx) {
  const [flights, setFlights] = useState<Flight[]>([]);
  const [hidden, setHidden] = useState<Map<string, number>>(() => new Map());
  const prev = useRef<View | null>(null);
  const nextId = useRef(1);

  useLayoutEffect(() => {
    const { view, fx, cardBox, chipAt, pot, deck, tableBox } = ctx;
    const before = prev.current, tp = view.tp;
    if (!fx.list.length || !tp) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const plan: Flight[] = [];
    const add = (f: Omit<Flight, 'id'>) => plan.push({ ...f, id: nextId.current++ });
    const n = view.seats.length;
    const dealt = fx.list.some(f => f.k === 'deal');
    for (const f of fx.list) {
      if (f.k === 'deal') {
        // One card at a time round the table, from the player after the caller.
        const order = Array.from({ length: n }, (_, k) => (tp.caller + 1 + k) % n).filter(i => tp.seats[i]?.inHand);
        let k = 0;
        for (let r = 0; r < tp.call.cards; r++) {
          for (const s of order) {
            const to = cardBox(s, r);
            if (to) add({ from: deck, to, a: BACK, delay: k * 50, dur: 380, arc: 0, hide: [`${s}:${r}`] });
            k++;
          }
        }
        tp.table.forEach((c, i) => {
          const to = tableBox(i);
          if (to) add({ from: deck, to, a: BACK, b: { card: c }, delay: k * 50 + i * 140, dur: 460, arc: 0, hide: [`t:${i}`] });
        });
      } else if (f.k === 'boot') {
        // Everyone's boot slides in while the cards go out (a waiting chip would sit on its owner's face).
        tp.seats.forEach((t, i) => {
          const at = chipAt(i);
          if (t.inHand && at) add({ from: coin(at), to: coin(pot), a: CHIP, delay: i * 40, dur: 560, arc: 18, hide: [] });
        });
      } else if (f.k === 'bet') {
        const at = chipAt(f.seat);
        if (at) add({ from: coin(at), to: coin(pot), a: CHIP, delay: 0, dur: 520, arc: 22, hide: [] });
      } else if (f.k === 'win') {
        const at = chipAt(f.seat);
        if (at) for (let j = 0; j < 4; j++) add({ from: coin(pot), to: coin(at), a: CHIP, delay: 300 + j * 90, dur: 700, arc: -26, hide: [] });
      }
    }
    // Cards that were face down to you a moment ago and are face up now turn over where they lie.
    if (!dealt && before && before.round === view.round) {
      view.seats.forEach((s, si) => s.cards.forEach((c, i) => {
        const box = cardBox(si, i);
        if (c && before.seats[si]?.cards[i] === null && box) {
          add({ from: box, to: box, a: BACK, b: { card: c }, delay: si * 120 + i * 70, dur: 440, arc: 0, hide: [`${si}:${i}`] });
        }
      }));
    }
    if (!plan.length) return;
    setHidden(h => {
      const m = new Map(h);
      plan.forEach(f => f.hide.forEach(k => m.set(k, (m.get(k) ?? 0) + 1)));
      return m;
    });
    setFlights(fs => [...fs, ...plan]);
  }, [ctx.fx.key]); // eslint-disable-line react-hooks/exhaustive-deps

  // Remember this view, to see which cards just became visible.
  useLayoutEffect(() => { prev.current = ctx.view; }, [ctx.view]);

  const landed = useCallback((f: Flight) => {
    setFlights(fs => fs.filter(x => x.id !== f.id));
    setHidden(h => {
      const m = new Map(h);
      f.hide.forEach(k => { const c = (m.get(k) ?? 1) - 1; if (c > 0) m.set(k, c); else m.delete(k); });
      return m;
    });
  }, []);

  return { flights, landed, hidden };
}
