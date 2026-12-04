// Where everything sits at a Teen Patti table, on the same two stages as Charpati: 390x772 for phones
// and 1440x900 for laptops and desktops, scaled to fit the screen. Layouts depend on how many other
// players there are and how many cards this round deals (2 to 5).
import type { Box } from './layout';

type Pt = { x: number; y: number };
export type TpSpot = {
  mat: { x: number; y: number; w: number; h: number }; // the band behind this player's cards
  av: Pt & { s: number }; // avatar centre and size
  name: Pt & { align: 'left' | 'center' };
  info: Pt & { align: 'left' | 'center' }; // chips and status
  cards: Box[];
  put: Pt; // chips they have in this round's pot
  hand: Pt; // their hand's name, when it's turned up
};
export type TpLayout = {
  kind: 'phone' | 'desktop';
  felt: { x: number; y: number; w: number; h: number; radius: number };
  seats: TpSpot[]; // the other players, in turn order after you
  hand: Box[]; // your cards
  handLabel: Pt;
  see: Pt; // the "See cards" button, over your cards
  game: Pt; // the pill naming this round's game
  jokers: Pt & { w: number; card: number }; // centre of the jokers corner; face-up joker card width
  pot: { x: number; y: number; w: number; h: number };
  stake: Pt;
  deck: Box; // cards are dealt from here
  center: { x: number; y: number; w: number; h: number }; // banners: the result, waiting for the call
  me: Pt; // your chips fly to and from here
  plate: { x: number; y: number; w: number };
  ticker: { x: number; y: number; w: number } | null;
  barY: number;
  btnsY: number;
  stampY: number;
};

const fan = (x: number, y: number, w: number, n: number, step: number): Box[] => Array.from({ length: n }, (_, i) => ({ x: x + i * step, y, w }));

// Your cards, centred and tilted a little like a held hand.
function yourHand(cx: number, y: number, w: number, n: number, gap: number, tilt: number): Box[] {
  const total = n * w + (n - 1) * gap, x0 = cx - total / 2;
  return Array.from({ length: n }, (_, i) => {
    const t = n > 1 ? i / (n - 1) - 0.5 : 0; // -0.5 .. 0.5
    return { x: x0 + i * (w + gap), y: y + Math.round(Math.abs(t) * 10), w, r: Math.round(t * 2 * tilt * 10) / 10 };
  });
}

// ---- Phones: a row across the table for each other player --------------------------------------
export function tpPhoneLayout(others: number, n: number): TpLayout {
  const W = 390, top = 82, gap = 6;
  const rowH = others <= 2 ? 78 : 66, cw = others <= 2 ? 38 : 34, ch = Math.round(cw * 1.4);
  const step = Math.round(cw * (n >= 5 ? 0.56 : n === 4 ? 0.64 : 0.72));
  const rows = Array.from({ length: others }, (_, k) => top + k * (rowH + gap));
  const seats: TpSpot[] = rows.map(ry => {
    const cy = ry + rowH / 2, span = cw + (n - 1) * step, x0 = 306 - span;
    return {
      mat: { x: 30, y: ry, w: 330, h: rowH },
      av: { x: 58, y: cy, s: rowH > 70 ? 40 : 34 },
      name: { x: 86, y: cy - 19, align: 'left' },
      info: { x: 86, y: cy + 3, align: 'left' },
      cards: fan(x0, ry + 5, cw, n, step),
      put: { x: 334, y: cy },
      hand: { x: x0 + span / 2, y: ry + 7 + ch },
    };
  });
  const yw = n >= 5 ? 58 : n === 4 ? 64 : 70, yh = Math.round(yw * 1.4);
  const feltBottom = 604, handTop = feltBottom - 14 - yh;
  const midTop = (others ? rows[others - 1] + rowH : top) + 8, midBottom = handTop - 26, mid = (midTop + midBottom) / 2;
  const gameY = Math.max(midTop + 4, mid - 56);
  const potY = Math.max(gameY + 30, mid - 26);
  return {
    kind: 'phone',
    felt: { x: 18, y: 72, w: 354, h: feltBottom - 72, radius: 38 },
    seats,
    hand: yourHand(W / 2, handTop, yw, n, n >= 4 ? 7 : 10, 6),
    handLabel: { x: W / 2, y: handTop - 21 },
    see: { x: W / 2, y: handTop + yh / 2 },
    game: { x: W / 2, y: gameY },
    jokers: { x: 82, y: potY + 28, w: 96, card: 24 },
    pot: { x: W / 2 - 60, y: potY, w: 120, h: 56 },
    stake: { x: 306, y: potY + 28 },
    deck: { x: W / 2 - 18, y: potY + 3, w: 36 },
    center: { x: 30, y: midTop, w: 330, h: midBottom - midTop },
    me: { x: 64, y: 636 },
    plate: { x: 40, y: 612, w: 310 },
    ticker: null,
    barY: 666,
    btnsY: 714,
    stampY: midTop,
  };
}

// ---- Laptops and desktops: seats round the rail, profiles outside it ----------------------------
type Slot = 'TL' | 'T' | 'TR' | 'L' | 'R' | 'BL' | 'BR';
const SLOTS: Record<Slot, { mat: Pt; av: Pt; side: 'right' | 'below' }> = {
  TL: { mat: { x: 384, y: 168 }, av: { x: 488, y: 108 }, side: 'right' },
  T: { mat: { x: 616, y: 168 }, av: { x: 720, y: 108 }, side: 'right' },
  TR: { mat: { x: 848, y: 168 }, av: { x: 952, y: 108 }, side: 'right' },
  L: { mat: { x: 206, y: 300 }, av: { x: 124, y: 330 }, side: 'below' },
  R: { mat: { x: 1026, y: 300 }, av: { x: 1316, y: 330 }, side: 'below' },
  BL: { mat: { x: 260, y: 470 }, av: { x: 164, y: 520 }, side: 'below' },
  BR: { mat: { x: 972, y: 470 }, av: { x: 1276, y: 520 }, side: 'below' },
};
// Turn order runs clockwise from you at the bottom: up the left side, across the top, down the right.
const ORDER: Record<number, Slot[]> = {
  1: ['T'], 2: ['TL', 'TR'], 3: ['L', 'T', 'R'], 4: ['L', 'TL', 'TR', 'R'], 5: ['L', 'TL', 'T', 'TR', 'R'],
  6: ['BL', 'L', 'TL', 'TR', 'R', 'BR'], 7: ['BL', 'L', 'TL', 'T', 'TR', 'R', 'BR'],
};

export function tpDesktopLayout(others: number, n: number): TpLayout {
  const cw = 50, step = n >= 5 ? 26 : n === 4 ? 32 : 40, span = cw + (n - 1) * step;
  const seats: TpSpot[] = (ORDER[Math.min(7, Math.max(1, others))] ?? []).slice(0, others).map(k => {
    const { mat, av, side } = SLOTS[k];
    return {
      mat: { x: mat.x, y: mat.y, w: 208, h: 96 },
      av: { x: av.x, y: av.y, s: 48 },
      name: side === 'right' ? { x: av.x + 34, y: av.y - 21, align: 'left' } : { x: av.x, y: av.y + 30, align: 'center' },
      info: side === 'right' ? { x: av.x + 34, y: av.y + 3, align: 'left' } : { x: av.x, y: av.y + 54, align: 'center' },
      cards: fan(mat.x + (208 - span) / 2, mat.y + 13, cw, n, step),
      put: { x: mat.x + 104, y: mat.y + 96 },
      hand: { x: mat.x + 104, y: mat.y - 13 },
    };
  });
  const yw = n >= 5 ? 84 : 92;
  return {
    kind: 'desktop',
    felt: { x: 170, y: 150, w: 1100, h: 540, radius: 270 },
    seats,
    hand: yourHand(720, 482, yw, n, 14, 4),
    handLabel: { x: 720, y: 458 },
    see: { x: 720, y: 482 + Math.round(yw * 0.7) },
    game: { x: 720, y: 296 },
    jokers: { x: 520, y: 360, w: 150, card: 40 },
    pot: { x: 620, y: 322, w: 200, h: 76 },
    stake: { x: 920, y: 360 },
    deck: { x: 696, y: 326, w: 48 },
    center: { x: 470, y: 282, w: 500, h: 170 },
    me: { x: 598, y: 740 },
    plate: { x: 570, y: 714, w: 300 },
    ticker: { x: 720, y: 22, w: 600 },
    barY: 780,
    btnsY: 818,
    stampY: 230,
  };
}
