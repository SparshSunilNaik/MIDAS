/**
 * MIDAS City world: layout and procedurally painted, original pixel-art buildings.
 * Every building reflects *stored* financial state passed in as CityState — the renderer
 * never computes or invents balances itself.
 */
import type { District } from '../../../src/core/city.ts';
import { P } from './sprites.ts';

export const WORLD_W = 1024;
export const WORLD_H = 320;
export const BASE = 232; // building ground line
export const LANE_Y = 249; // agents' feet on the boulevard
export const WATER_Y = 260;

export type BudgetLamp = 'ok' | 'warning' | 'over' | 'none';
export type GoalStage = 'seed' | 'sprout' | 'young' | 'mature' | 'complete';
export type GoalVisual = 'shield' | 'travel' | 'tech' | 'home' | 'bloom';

export interface CityState {
  liquidTier: number; // 0..5
  incomeLevel: number; // 0..1 (this month vs average)
  debtTier: number; // 0..5
  archiveTier: number; // 0..5
  stalls: { label: string; lamp: BudgetLamp }[]; // up to 4
  goals: { id?: string; name: string; stage: GoalStage; visual?: GoalVisual }[]; // up to 4
  portfolioTrend: 'up' | 'down' | 'flat' | 'none';
  forecastTrend: 'up' | 'down' | 'flat' | 'none';
  councilOnline: boolean[]; // 4 roles
}

export const DEFAULT_STATE: CityState = {
  liquidTier: 0,
  incomeLevel: 0,
  debtTier: 0,
  archiveTier: 0,
  stalls: [],
  goals: [],
  portfolioTrend: 'none',
  forecastTrend: 'none',
  councilOnline: [true, false, false, false],
};

export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Ctx = CanvasRenderingContext2D;
const r = (c: Ctx, x: number, y: number, w: number, h: number, col: string) => {
  c.fillStyle = col;
  c.fillRect(x, y, w, h);
};

function windows(c: Ctx, x: number, y: number, cols: number, rows: number, w: number, h: number, gx: number, gy: number, lit: number, rand: () => number, warm = true) {
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < cols; i++) {
      const on = rand() < lit;
      const col = on ? (warm ? (rand() < 0.25 ? P.goldHi : '#C9A56A') : rand() < 0.3 ? P.cyan : '#4FA3B8') : '#0D1326';
      r(c, x + i * (w + gx), y + j * (h + gy), w, h, col);
    }
}

/** Rim-light the right edge, shade the left edge: light comes from the ringed planet. */
function rim(c: Ctx, x: number, y: number, w: number, h: number) {
  r(c, x + w - 1, y, 1, h, '#33406A');
  r(c, x, y, 1, h, '#0C1222');
}

function disc(c: Ctx, cx: number, cy: number, rad: number, col: string, top = false) {
  for (let y = -rad; y <= (top ? 0 : rad); y++) {
    const half = Math.floor(Math.sqrt(rad * rad - y * y));
    r(c, cx - half, cy + y, half * 2 + 1, 1, col);
  }
}

export interface Building {
  district: District;
  label: string;
  x: number;
  w: number;
  h: number;
  door: number; // x offset of the door within the building
  paint: (c: Ctx, s: CityState) => void;
  /** Light/animation overlay painted every frame into world space (cheap). */
  glow?: (c: Ctx, t: number, s: CityState, x: number, y: number) => void;
}

// ------------------------------------------------------------------------------- buildings

const incomeTower: Building = {
  district: 'income',
  label: 'Income Tower',
  x: 20,
  w: 60,
  h: 158,
  door: 30,
  paint(c, s) {
    const rand = rng(11);
    const H = this.h;
    // lower podium
    r(c, 6, 96, 48, H - 96, '#18203A');
    rim(c, 6, 96, 48, H - 96);
    windows(c, 10, 102, 6, 7, 4, 3, 3, 4, 0.35, rand);
    // shaft
    r(c, 16, 22, 28, 80, '#1B2440');
    rim(c, 16, 22, 28, 80);
    // floors lit in proportion to this month's income vs. average
    const floors = 18;
    const lit = Math.round(Math.min(Math.max(s.incomeLevel, 0), 1.2) * floors);
    for (let f = 0; f < floors; f++) {
      const y = 98 - f * 4;
      const on = f < lit;
      r(c, 19, y, 22, 2, on ? (f % 5 === 0 ? P.goldHi : '#CFA866') : '#10172B');
    }
    // gold edge strips
    r(c, 17, 22, 1, 80, P.goldLo);
    r(c, 42, 22, 1, 80, P.goldLo);
    // crown and spire
    r(c, 20, 14, 20, 8, '#222D4D');
    r(c, 22, 12, 16, 2, P.gold);
    r(c, 28, 2, 4, 10, '#2A3557');
    r(c, 29, 0, 2, 2, P.goldHi);
    // up-arrow emblem
    const ax = 27;
    r(c, ax + 2, 15, 2, 6, P.goldHi);
    r(c, ax + 1, 16, 4, 1, P.goldHi);
    r(c, ax, 17, 6, 1, P.gold);
    // entrance
    r(c, 24, H - 12, 12, 12, '#0B1020');
    r(c, 25, H - 11, 10, 11, '#2B2414');
    r(c, 24, H - 13, 12, 1, P.gold);
  },
  glow(c, t, _s, x, y) {
    const on = Math.floor(t / 900) % 2 === 0;
    r(c, x + 29, y, 2, 2, on ? '#FFF4D6' : P.goldLo);
    if (on) {
      c.globalAlpha = 0.25;
      r(c, x + 27, y - 2, 6, 6, P.gold);
      c.globalAlpha = 1;
    }
  },
};

const treasury: Building = {
  district: 'treasury',
  label: 'Treasury',
  x: 104,
  w: 112,
  h: 98,
  door: 56,
  paint(c, s) {
    const H = this.h;
    // steps
    r(c, 4, H - 4, 104, 4, '#3B4A70');
    r(c, 8, H - 7, 96, 3, '#33406A');
    r(c, 12, H - 10, 88, 3, '#2A3557');
    // hall
    r(c, 14, 40, 84, H - 50, '#141B31');
    // columns
    for (let i = 0; i < 6; i++) {
      const cx = 16 + i * 15;
      if (i === 2 || i === 3) continue;
      r(c, cx, 42, 6, H - 52, '#8D95AB');
      r(c, cx + 4, 42, 2, H - 52, '#C9CFDC');
      r(c, cx, 42, 1, H - 52, '#5D6680');
      r(c, cx - 1, 40, 8, 2, '#C9CFDC');
      r(c, cx - 1, H - 12, 8, 2, '#5D6680');
    }
    // entablature with gold band
    r(c, 10, 32, 92, 8, '#222D4D');
    r(c, 10, 36, 92, 1, P.gold);
    // pediment
    for (let i = 0; i < 16; i++) r(c, 12 + i * 3, 31 - i, 88 - i * 6, 1, i === 15 ? P.gold : '#1D2742');
    r(c, 12, 31, 88, 1, P.goldLo);
    // dome
    disc(c, 56, 16, 11, '#9C7A3A', true);
    disc(c, 56, 16, 9, P.gold, true);
    r(c, 50, 9, 3, 3, P.goldHi);
    r(c, 55, 2, 2, 4, P.goldHi);
    // vault door (circular, gold)
    const vx = 56;
    const vy = H - 30;
    disc(c, vx, vy, 13, '#2B2414');
    disc(c, vx, vy, 12, P.goldLo);
    disc(c, vx, vy, 10, '#3A2F18');
    disc(c, vx, vy, 4, P.gold);
    for (const [dx, dy] of [
      [0, -8],
      [0, 8],
      [-8, 0],
      [8, 0],
      [-6, -6],
      [6, 6],
      [-6, 6],
      [6, -6],
    ] as const)
      r(c, vx + dx - 1, vy + dy - 1, 2, 2, P.gold);
    // gold bar stacks — height follows the liquid-balance tier
    const tier = Math.max(0, Math.min(5, s.liquidTier));
    for (let row = 0; row < tier; row++) {
      for (let k = 0; k < 3 - (row % 2); k++) {
        const bx = 22 + k * 8 + (row % 2) * 4;
        const by = H - 14 - row * 3;
        r(c, bx, by, 7, 3, P.goldLo);
        r(c, bx + 1, by, 5, 1, P.goldHi);
        r(c, bx + 84 - 24, by, 7, 3, P.goldLo);
        r(c, bx + 84 - 23, by, 5, 1, P.goldHi);
      }
    }
  },
  glow(c, t, _s, x, y) {
    const pulse = (Math.sin(t / 700) + 1) / 2;
    c.globalAlpha = 0.12 + pulse * 0.12;
    disc(c, x + 56, y + this.h - 30, 15, P.gold);
    c.globalAlpha = 1;
  },
};

const STALL_COLORS: [string, string][] = [
  [P.coral, '#F6D3CF'],
  [P.gold, '#F7E6C2'],
  [P.cyan, '#CFF3F8'],
  [P.violet, '#E3DAFA'],
];

const expenseMarket: Building = {
  district: 'expenses',
  label: 'Expense Market',
  x: 236,
  w: 132,
  h: 74,
  door: 66,
  paint(c, s) {
    const H = this.h;
    // back arcade
    r(c, 0, 20, 132, H - 20, '#151C33');
    rim(c, 0, 20, 132, H - 20);
    r(c, 0, 18, 132, 2, '#2A3557');
    windows(c, 4, 24, 16, 1, 6, 3, 2, 0, 0.5, rng(31));
    for (let i = 0; i < 4; i++) {
      const sx = 2 + i * 33;
      const [a, b] = STALL_COLORS[i]!;
      // sign board with category lamp
      r(c, sx + 3, 32, 25, 9, '#0D1326');
      r(c, sx + 3, 32, 25, 1, '#2A3557');
      const lamp = s.stalls[i]?.lamp ?? 'none';
      const lampCol = lamp === 'ok' ? P.mint : lamp === 'warning' ? P.amber : lamp === 'over' ? P.coral : '#2A3557';
      // shape encodes status too (colour-independent): ok = dot, warning = triangle, over = "!"
      if (lamp === 'ok') r(c, sx + 22, 35, 3, 3, lampCol);
      else if (lamp === 'warning') {
        r(c, sx + 23, 35, 1, 1, lampCol);
        r(c, sx + 22, 36, 3, 1, lampCol);
        r(c, sx + 21, 37, 5, 1, lampCol);
      } else if (lamp === 'over') {
        r(c, sx + 23, 34, 1, 3, lampCol);
        r(c, sx + 23, 38, 1, 1, lampCol);
      } else r(c, sx + 22, 35, 3, 3, lampCol);
      // tiny goods glyph
      r(c, sx + 6, 35, 2, 3, a);
      r(c, sx + 9, 34, 2, 4, b);
      r(c, sx + 12, 36, 6, 2, a);
      // awning stripes with scalloped edge
      for (let k = 0; k < 29; k++) r(c, sx + 1 + k, 43, 1, 7, Math.floor(k / 3) % 2 ? a : b);
      for (let k = 0; k < 29; k += 3) r(c, sx + 2 + k, 50, 2, 1, a);
      // stall interior & counter
      r(c, sx + 2, 51, 27, H - 59, '#0E1427');
      r(c, sx + 4, 55, 6, 4, a);
      r(c, sx + 12, 54, 5, 5, b);
      r(c, sx + 19, 56, 7, 3, a);
      r(c, sx + 1, H - 8, 29, 4, '#2A3557');
      r(c, sx + 1, H - 8, 29, 1, '#4A5A86');
      r(c, sx + 1, H - 4, 29, 4, '#1A2240');
    }
    // central gate
    r(c, 60, H - 14, 12, 14, '#0B1020');
    r(c, 59, H - 15, 14, 1, P.gold);
  },
  glow(c, t, _s, x, y) {
    // string lights along the roofline
    for (let i = 0; i < 22; i++) {
      const on = (Math.floor(t / 400) + i) % 4 !== 0;
      const col = [P.goldHi, P.coral, P.cyan, P.violet][i % 4]!;
      r(c, x + 3 + i * 6, y + 16 + (i % 2), 1, 1, on ? col : '#1A2240');
    }
  },
};

const debtOffice: Building = {
  district: 'debt',
  label: 'Debt Office',
  x: 382,
  w: 70,
  h: 114,
  door: 38,
  paint(c, s) {
    const H = this.h;
    r(c, 6, 20, 58, H - 20, '#1A1F33');
    rim(c, 6, 20, 58, H - 20);
    r(c, 2, 16, 66, 5, '#262C45');
    r(c, 2, 20, 66, 1, '#0C1020');
    windows(c, 12, 28, 6, 9, 4, 4, 4, 4, 0.3, rng(41), false);
    // coral neon sign: % glyph
    r(c, 0, 34, 8, 22, '#120E18');
    const g = P.coral;
    r(c, 2, 37, 2, 2, g);
    r(c, 5, 39, 1, 3, g);
    r(c, 4, 42, 1, 3, g);
    r(c, 3, 45, 1, 3, g);
    r(c, 4, 50, 2, 2, g);
    // stack of paperwork on the roof — follows the liability tier
    const tier = Math.max(0, Math.min(5, s.debtTier));
    for (let i = 0; i < tier * 2; i++) {
      r(c, 18 + (i % 2), 14 - i * 2, 16, 2, i % 2 ? '#D8D4C8' : '#B8B3A6');
    }
    r(c, 44, 8, 3, 8, '#2A3557');
    // entrance
    r(c, 30, H - 16, 16, 16, '#0B0F1C');
    r(c, 31, H - 15, 14, 15, '#2A1C22');
    r(c, 37, H - 15, 1, 15, '#4A2E36');
    r(c, 29, H - 17, 18, 1, P.coral);
  },
  glow(c, t, _s, x, y) {
    const flick = Math.floor(t / 130) % 23 === 0;
    if (!flick) {
      c.globalAlpha = 0.16;
      r(c, x - 2, y + 32, 12, 26, P.coral);
      c.globalAlpha = 1;
    }
  },
};

const ledgerArchive: Building = {
  district: 'archive',
  label: 'Ledger Archive',
  x: 470,
  w: 98,
  h: 126,
  door: 49,
  paint(c, s) {
    const H = this.h;
    // wings
    r(c, 0, 62, 98, H - 62, '#161D34');
    rim(c, 0, 62, 98, H - 62);
    // rotunda
    r(c, 22, 30, 54, H - 30, '#1A2240');
    rim(c, 22, 30, 54, H - 30);
    disc(c, 49, 30, 24, '#1F2A4B', true);
    disc(c, 49, 30, 21, '#24315A', true);
    r(c, 25, 29, 48, 2, P.blue);
    // crystal finial
    r(c, 48, 0, 2, 7, P.cyan);
    r(c, 47, 3, 4, 2, P.blue);
    // tall arched windows showing bookshelves
    const density = 0.35 + Math.min(5, s.archiveTier) * 0.12;
    const rand = rng(51);
    for (let wi = 0; wi < 3; wi++) {
      const wx = 28 + wi * 15;
      r(c, wx, 42, 12, 50, '#0B1020');
      r(c, wx + 1, 40, 10, 2, '#0B1020');
      for (let shelf = 0; shelf < 8; shelf++) {
        const sy = 44 + shelf * 6;
        r(c, wx, sy + 5, 12, 1, '#2A3557');
        for (let b = 0; b < 11; b++) {
          if (rand() > density) continue;
          const col = [P.blue, P.blueLo, P.violet, P.goldLo, '#5C8BD6'][Math.floor(rand() * 5)]!;
          r(c, wx + 1 + b, sy + 1 + (rand() < 0.3 ? 1 : 0), 1, 4, col);
        }
      }
    }
    windows(c, 4, 68, 3, 5, 3, 4, 3, 5, 0.5, rng(52), false);
    windows(c, 80, 68, 3, 5, 3, 4, 3, 5, 0.5, rng(53), false);
    // entrance
    r(c, 42, H - 18, 14, 18, '#0A0E1A');
    r(c, 43, H - 17, 12, 17, '#13213F');
    r(c, 41, H - 19, 16, 1, P.blue);
  },
  glow(c, t, _s, x, y) {
    const p = (Math.sin(t / 600) + 1) / 2;
    c.globalAlpha = 0.25 + p * 0.35;
    r(c, x + 47, y - 1, 4, 8, P.cyan);
    c.globalAlpha = 0.07 + p * 0.05;
    r(c, x + 26, y + 40, 46, 54, P.blue);
    c.globalAlpha = 1;
  },
};

export function tree(c: Ctx, cx: number, base: number, stage: GoalStage) {
  const leaf = P.mint;
  const leafLo = P.mintLo;
  const trunk = '#6B4E2E';
  r(c, cx - 5, base - 2, 11, 2, '#3A2B1C'); // soil mound
  switch (stage) {
    case 'seed':
      r(c, cx - 1, base - 3, 3, 1, '#8A6A40');
      r(c, cx, base - 4, 1, 1, leaf);
      break;
    case 'sprout':
      r(c, cx, base - 7, 1, 5, leafLo);
      r(c, cx - 2, base - 8, 2, 2, leaf);
      r(c, cx + 1, base - 7, 2, 2, leaf);
      break;
    case 'young':
      r(c, cx, base - 10, 1, 8, trunk);
      disc(c, cx, base - 13, 4, leafLo);
      disc(c, cx, base - 14, 3, leaf);
      break;
    case 'mature':
    case 'complete':
      r(c, cx - 1, base - 12, 2, 10, trunk);
      disc(c, cx, base - 18, 7, leafLo);
      disc(c, cx - 1, base - 19, 5, leaf);
      r(c, cx - 3, base - 22, 2, 2, '#C8F5DC');
      if (stage === 'complete') {
        for (const [dx, dy] of [
          [-4, -16],
          [3, -20],
          [2, -14],
          [-1, -22],
        ] as const)
          r(c, cx + dx, base + dy, 2, 2, P.gold);
      }
      break;
  }
}

/** One Savings Garden plot. The visual theme is chosen per goal; growth comes from stored progress. */
export function plot(c: Ctx, cx: number, base: number, stage: GoalStage, visual: GoalVisual) {
  const lvl = { seed: 0, sprout: 1, young: 2, mature: 3, complete: 4 }[stage];
  switch (visual) {
    case 'home': {
      // a little house raised course by course
      r(c, cx - 7, base - 2, 15, 2, '#3A2B1C');
      r(c, cx - 6, base - 3, 13, 1, '#7A7466'); // foundation
      if (lvl >= 1) {
        r(c, cx - 6, base - 9, 1, 6, '#8A6A44');
        r(c, cx + 6, base - 9, 1, 6, '#8A6A44');
        r(c, cx - 6, base - 10, 13, 1, '#8A6A44');
      }
      if (lvl >= 2) r(c, cx - 5, base - 9, 11, 6, '#B7A58A');
      if (lvl >= 3) {
        for (let k = 0; k < 5; k++) r(c, cx - 7 + k, base - 11 - k, 15 - k * 2, 1, k === 4 ? P.coral : '#9C5A52');
        r(c, cx - 1, base - 7, 3, 4, '#5A4128');
      }
      if (lvl >= 4) {
        r(c, cx + 3, base - 8, 2, 2, P.goldHi); // lit window
        r(c, cx + 4, base - 16, 2, 3, '#7A7466'); // chimney
      }
      break;
    }
    case 'tech': {
      r(c, cx - 5, base - 2, 11, 2, '#2E3550');
      r(c, cx - 3, base - 3, 7, 1, '#4A5A86'); // circuit soil
      const crystal = (x: number, h: number, col: string) => {
        for (let k = 0; k < h; k++) r(c, cx + x - (k > h - 3 ? 0 : 1), base - 3 - k, k > h - 3 ? 1 : 3, 1, col);
      };
      if (lvl === 0) r(c, cx, base - 4, 1, 1, P.cyan);
      if (lvl >= 1) crystal(-2, 4, '#4FA3B8');
      if (lvl >= 1) crystal(2, 3, '#4FA3B8');
      if (lvl >= 2) crystal(0, 8, P.cyan);
      if (lvl >= 3) {
        crystal(0, 13, '#9BEAF5');
        r(c, cx - 4, base - 6, 1, 3, P.cyanLo);
        r(c, cx + 4, base - 7, 1, 4, P.cyanLo);
      }
      if (lvl >= 4) r(c, cx, base - 17, 1, 2, P.goldHi);
      break;
    }
    default: {
      tree(c, cx, base, stage);
      if (visual === 'shield' && lvl >= 2) {
        // protective oak: a gold-rimmed shield on the trunk
        r(c, cx - 2, base - 9, 4, 3, P.goldLo);
        r(c, cx - 1, base - 9, 2, 3, P.blue);
        r(c, cx - 1, base - 6, 2, 1, P.goldLo);
      }
      if (visual === 'travel' && lvl >= 2) {
        // paper lantern hanging from a branch
        r(c, cx + 5, base - 16, 1, 3, '#6B4E2E');
        r(c, cx + 4, base - 13, 3, 3, P.amber);
        r(c, cx + 5, base - 12, 1, 1, P.goldHi);
      }
      if (visual === 'travel' && lvl >= 4) {
        // a paper plane heading off on the trip
        r(c, cx - 8, base - 26, 4, 1, '#F2F0EA');
        r(c, cx - 7, base - 25, 2, 1, '#A8B5C9');
      }
    }
  }
  if (lvl >= 4) {
    // completed: a small gold pennant and flowers
    r(c, cx + 7, base - 14, 1, 12, '#C9CFDC');
    r(c, cx + 8, base - 14, 4, 1, P.gold);
    r(c, cx + 8, base - 13, 3, 1, P.gold);
    r(c, cx + 8, base - 12, 2, 1, P.goldLo);
    for (const [dx, col] of [
      [-6, P.coral],
      [-3, P.violet],
      [3, P.goldHi],
    ] as const)
      r(c, cx + dx, base - 3, 1, 1, col);
  }
}

/** World-space rectangles of the four garden plots (for click/keyboard inspection). */
export function gardenPlots(): { index: number; x: number; y: number; w: number; h: number }[] {
  const g = BUILDINGS.find((b) => b.district === 'savings')!;
  return [0, 1, 2, 3].map((i) => ({ index: i, x: g.x + 16 + i * 27 - 11, y: BASE - 34, w: 22, h: 34 }));
}

const savingsGarden: Building = {
  district: 'savings',
  label: 'Savings Garden',
  x: 588,
  w: 114,
  h: 66,
  door: 57,
  paint(c, s) {
    const H = this.h;
    // greenhouse arch: glass panes
    for (let y = 0; y < 44; y++) {
      const half = Math.floor(Math.sqrt(Math.max(0, 52 * 52 - (52 - y - 8) ** 2)) * 1.05);
      const w = Math.min(half, 54);
      if (y < 8) continue;
      r(c, 57 - w, y + 10, w * 2, 1, y % 6 === 0 ? '#3E8A6A' : 'rgba(80,160,130,0.10)');
    }
    for (let k = -4; k <= 4; k++) r(c, 57 + k * 12, 22, 1, 40, 'rgba(143,224,182,0.35)');
    r(c, 3, H - 6, 108, 6, '#2A3A36');
    r(c, 3, H - 6, 108, 1, '#3E8A6A');
    // planter beds and goal trees (stage derived from stored goal progress)
    const goals = s.goals.slice(0, 4);
    for (let i = 0; i < 4; i++) {
      const cx = 16 + i * 27;
      r(c, cx - 9, H - 10, 19, 4, '#3A2B1C');
      r(c, cx - 9, H - 10, 19, 1, '#5A4128');
      const g = goals[i];
      if (g) plot(c, cx, H - 8, g.stage, g.visual ?? 'bloom');
    }
    // gate
    r(c, 52, H - 16, 10, 10, '#0B1020');
    r(c, 51, H - 17, 12, 1, P.mint);
  },
  glow(c, t, s, x, y) {
    s.goals.slice(0, 4).forEach((g, i) => {
      if (g.stage !== 'complete') return;
      const on = (Math.floor(t / 300) + i) % 3 === 0;
      if (on) r(c, x + 16 + i * 27 + 3, y + this.h - 30, 1, 1, '#FFF4D6');
    });
  },
};

const observatory: Building = {
  district: 'investments',
  label: 'Investment Observatory',
  x: 720,
  w: 86,
  h: 110,
  door: 43,
  paint(c, s) {
    const H = this.h;
    r(c, 8, 46, 70, H - 46, '#171E36');
    rim(c, 8, 46, 70, H - 46);
    r(c, 4, 42, 78, 4, '#2A3557');
    // dome
    disc(c, 43, 42, 24, '#5D6680', true);
    disc(c, 43, 42, 22, '#8D95AB', true);
    disc(c, 43, 42, 18, '#A7AFC2', true);
    r(c, 41, 19, 4, 23, '#1A2240'); // slit
    // telescope pointing toward the ringed planet
    for (let i = 0; i < 14; i++) r(c, 44 + i, 22 - i, 3, 3, i > 11 ? P.silver : '#3B4A70');
    // portfolio window: small bar chart, colour + arrow shape show the trend
    r(c, 14, 54, 26, 18, '#0B1020');
    const bars = s.portfolioTrend === 'down' ? [10, 8, 7, 5] : s.portfolioTrend === 'flat' ? [6, 7, 6, 7] : [4, 6, 8, 11];
    const col = s.portfolioTrend === 'down' ? P.coral : s.portfolioTrend === 'none' ? '#2A3557' : P.mint;
    bars.forEach((b, i) => {
      r(c, 17 + i * 5, 70 - b, 3, b, col);
    });
    windows(c, 48, 54, 4, 4, 4, 3, 3, 4, 0.45, rng(61), false);
    // entrance
    r(c, 36, H - 16, 14, 16, '#0A0E1A');
    r(c, 35, H - 17, 16, 1, P.silver);
  },
};

const forecastSpire: Building = {
  district: 'forecast',
  label: 'Forecast Spire',
  x: 826,
  w: 58,
  h: 170,
  door: 29,
  paint(c, s) {
    const H = this.h;
    // tapered needle
    for (let y = 8; y < H; y++) {
      const w = Math.round(2 + ((y - 8) / (H - 8)) * 20);
      r(c, 29 - Math.floor(w / 2), y, w, 1, '#1A2140');
      r(c, 29 + Math.ceil(w / 2) - 1, y, 1, 1, '#34406B');
    }
    r(c, 28, 20, 2, H - 40, P.violetLo);
    // base pavilion
    r(c, 8, H - 22, 42, 22, '#181F38');
    rim(c, 8, H - 22, 42, 22);
    r(c, 6, H - 24, 46, 2, P.violet);
    // trend glyph (shape + colour)
    const tc = s.forecastTrend === 'down' ? P.coral : s.forecastTrend === 'up' ? P.mint : P.violet;
    if (s.forecastTrend === 'up') {
      r(c, 28, 70, 2, 6, tc);
      r(c, 27, 71, 4, 1, tc);
      r(c, 26, 72, 6, 1, tc);
    } else if (s.forecastTrend === 'down') {
      r(c, 28, 70, 2, 6, tc);
      r(c, 27, 74, 4, 1, tc);
      r(c, 26, 73, 6, 1, tc);
    } else r(c, 26, 72, 6, 2, tc);
    r(c, 24, H - 14, 10, 14, '#0A0E1A');
  },
  glow(c, t, _s, x, y) {
    // three orbital rings with a travelling bright segment
    const rings = [
      [40, 18, 3],
      [70, 22, 4],
      [104, 26, 5],
    ] as const;
    rings.forEach(([cy, rx, ry], i) => {
      const speed = 0.0012 + i * 0.0004;
      for (let a = 0; a < 48; a++) {
        const ang = (a / 48) * Math.PI * 2;
        const px = Math.round(x + 29 + Math.cos(ang) * rx);
        const py = Math.round(y + cy + Math.sin(ang) * ry);
        const d = (((ang - t * speed) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
        const hot = d < 0.7;
        if (Math.sin(ang) < 0 && !hot) continue; // back half hidden behind the spire
        c.fillStyle = hot ? '#E6DCFF' : 'rgba(184,163,240,0.55)';
        c.fillRect(px, py, 1, 1);
      }
    });
    r(c, x + 28, y + 2, 2, 2, Math.floor(t / 700) % 2 ? P.violet : '#E6DCFF');
  },
};

const aiCouncil: Building = {
  district: 'council',
  label: 'AI Council',
  x: 904,
  w: 116,
  h: 102,
  door: 58,
  paint(c) {
    const H = this.h;
    r(c, 6, H - 6, 104, 6, '#3B4A70');
    r(c, 12, H - 10, 92, 4, '#33406A');
    r(c, 18, 50, 80, H - 60, '#151B33');
    // half dome of violet glass with silver ribs
    disc(c, 58, 50, 40, '#8793A8', true);
    disc(c, 58, 50, 38, '#2B2552', true);
    for (let k = -3; k <= 3; k++) {
      for (let y = 0; y < 38; y++) {
        const half = Math.sqrt(38 * 38 - y * y);
        r(c, Math.round(58 + (k / 3.5) * half), 50 - y, 1, 1, 'rgba(213,220,232,0.45)');
      }
    }
    r(c, 16, 48, 84, 3, '#D5DCE8');
    // colonnade
    for (let i = 0; i < 7; i++) {
      const cx = 22 + i * 12;
      if (i === 3) continue;
      r(c, cx, 51, 4, H - 61, '#9AA3B8');
      r(c, cx + 3, 51, 1, H - 61, '#D5DCE8');
    }
    // chamber entrance
    r(c, 52, H - 34, 12, 24, '#0A0E1A');
    r(c, 53, H - 33, 10, 23, '#241D45');
    r(c, 51, H - 35, 14, 1, P.violet);
    r(c, 57, 8, 2, 4, '#D5DCE8');
  },
  glow(c, t, _s, x, y) {
    // rotating holographic octahedron above the dome
    const cx = x + 58;
    const cy = y - 2;
    const a = t / 900;
    const pts: [number, number][] = [];
    for (let i = 0; i < 4; i++) {
      const ang = a + (i * Math.PI) / 2;
      pts.push([Math.round(cx + Math.cos(ang) * 7), Math.round(cy + Math.sin(ang) * 2.5)]);
    }
    c.fillStyle = 'rgba(116,220,235,0.85)';
    for (const [px, py] of pts) {
      line(c, px, py, cx, cy - 8);
      line(c, px, py, cx, cy + 8);
    }
    c.fillStyle = 'rgba(184,163,240,0.9)';
    for (let i = 0; i < 4; i++) line(c, pts[i]![0], pts[i]![1], pts[(i + 1) % 4]![0], pts[(i + 1) % 4]![1]);
    c.globalAlpha = 0.18;
    r(c, cx - 1, cy + 8, 2, 10, P.cyan);
    c.globalAlpha = 1;
  },
};

function line(c: Ctx, x0: number, y0: number, x1: number, y1: number) {
  const dx = Math.abs(x1 - x0);
  const dy = -Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1;
  const sy = y0 < y1 ? 1 : -1;
  let err = dx + dy;
  for (let i = 0; i < 64; i++) {
    c.fillRect(x0, y0, 1, 1);
    if (x0 === x1 && y0 === y1) break;
    const e2 = 2 * err;
    if (e2 >= dy) {
      err += dy;
      x0 += sx;
    }
    if (e2 <= dx) {
      err += dx;
      y0 += sy;
    }
  }
}

export const BUILDINGS: Building[] = [incomeTower, treasury, expenseMarket, debtOffice, ledgerArchive, savingsGarden, observatory, forecastSpire, aiCouncil];

export function buildingFor(d: District): Building {
  return BUILDINGS.find((b) => b.district === d)!;
}

export function doorX(d: District): number {
  const b = buildingFor(d);
  return b.x + b.door;
}

// ------------------------------------------------------------------------------- backdrop

/** Sky gradient, stars and the ringed planet (static). */
export function paintSky(c: Ctx) {
  const g = c.createLinearGradient(0, 0, 0, BASE);
  g.addColorStop(0, '#04060E');
  g.addColorStop(0.55, '#0A1024');
  g.addColorStop(0.85, '#141B3A');
  g.addColorStop(1, '#1D2142');
  c.fillStyle = g;
  c.fillRect(0, 0, WORLD_W, WORLD_H);
  const rand = rng(7);
  for (let i = 0; i < 160; i++) {
    const x = Math.floor(rand() * WORLD_W);
    const y = Math.floor(rand() * 150);
    const b = rand();
    c.fillStyle = b > 0.92 ? '#FFF4D6' : b > 0.7 ? '#A8B5C9' : '#4A5675';
    c.fillRect(x, y, 1, 1);
  }
  // ringed planet (the city's "moon")
  const px = 470;
  const py = 58;
  disc(c, px, py, 17, '#1E2340');
  disc(c, px + 1, py - 1, 16, '#2E3358');
  disc(c, px + 3, py - 3, 13, '#3A406B');
  for (let y = -16; y <= 16; y++) {
    const half = Math.floor(Math.sqrt(16 * 16 - y * y));
    c.fillStyle = 'rgba(232,193,118,0.20)';
    c.fillRect(px + half - 4, py + y, 4, 1); // lit limb
  }
  for (let i = -34; i <= 34; i++) {
    const y = Math.round(py + i * 0.18 + Math.sqrt(Math.max(0, 1 - (i / 34) ** 2)) * 5);
    if (i > -14 && i < 14 && y < py + 4) continue;
    c.fillStyle = Math.abs(i) > 28 ? 'rgba(232,193,118,0.45)' : 'rgba(232,193,118,0.8)';
    c.fillRect(px + i, y, 1, 1);
  }
}

/** A layer of distant towers. Width exceeds the world for parallax. */
export function paintSkyline(c: Ctx, width: number, seed: number, dark: string, edge: string, winA: string, density: number, minH: number, maxH: number) {
  const rand = rng(seed);
  let x = -10;
  while (x < width) {
    const w = 10 + Math.floor(rand() * 26);
    const h = minH + Math.floor(rand() * (maxH - minH));
    const top = BASE - h;
    r(c, x, top, w, h + 2, dark);
    r(c, x + w - 1, top, 1, h, edge);
    if (rand() < 0.35) r(c, x + Math.floor(w / 2), top - 6, 1, 6, edge);
    if (rand() < 0.2) {
      r(c, x + 2, top - 3, w - 4, 3, dark);
    }
    for (let yy = top + 4; yy < BASE - 4; yy += 4) {
      for (let xx = x + 2; xx < x + w - 2; xx += 3) {
        if (rand() < density) {
          c.fillStyle = rand() < 0.5 ? winA : 'rgba(116,220,235,0.35)';
          c.fillRect(xx, yy, 1, 1);
        }
      }
    }
    x += w + Math.floor(rand() * 6);
  }
}

/** Boulevard, promenade, lamps and railing (static). */
export function paintGround(c: Ctx) {
  r(c, 0, BASE, WORLD_W, 6, '#1E2745'); // promenade
  r(c, 0, BASE, WORLD_W, 1, '#3B4A70');
  for (let x = 0; x < WORLD_W; x += 8) r(c, x, BASE + 3, 1, 3, '#18203A');
  r(c, 0, BASE + 6, WORLD_W, WATER_Y - BASE - 8, '#121931'); // boulevard
  for (let x = 4; x < WORLD_W; x += 16) r(c, x, LANE_Y + 3, 8, 1, 'rgba(232,193,118,0.22)');
  r(c, 0, WATER_Y - 2, WORLD_W, 2, '#2A3557'); // railing
  for (let x = 2; x < WORLD_W; x += 12) r(c, x, WATER_Y - 5, 1, 3, '#2A3557');
  r(c, 0, WATER_Y - 5, WORLD_W, 1, '#3B4A70');
}

export const LAMPS = Array.from({ length: 16 }, (_, i) => 30 + i * 64);

export function paintLamps(c: Ctx, t: number) {
  for (const x of LAMPS) {
    r(c, x, BASE - 12, 1, 12, '#3B4A70');
    r(c, x - 1, BASE - 13, 3, 1, '#5D6680');
    const flick = Math.floor((t + x * 37) / 120) % 41 === 0;
    r(c, x, BASE - 14, 1, 1, flick ? '#6A5A3A' : P.goldHi);
    if (!flick) {
      c.globalAlpha = 0.1;
      disc(c, x, BASE - 14, 5, P.gold);
      c.globalAlpha = 0.06;
      r(c, x - 6, BASE, 13, 10, P.gold);
      c.globalAlpha = 1;
    }
  }
}

// ------------------------------------------------------------------------------- lighting

export type LightingMode = 'night' | 'day' | 'auto' | 'cycle';

export interface SkyLook {
  top: string;
  mid: string;
  low: string;
  horizon: string;
  stars: number; // 0..1
  planet: number; // 0..1
  lights: number; // window / lamp intensity 0..1
  tint: [number, number, number, number]; // grade over buildings (rgba, a 0..1)
  water: string;
}

type Key = [hour: number, look: SkyLook];
const NIGHT: SkyLook = { top: '#04060E', mid: '#0A1024', low: '#141B3A', horizon: '#1D2142', stars: 1, planet: 1, lights: 1, tint: [0, 0, 0, 0], water: '#060A17' };
const KEYS: Key[] = [
  [0, NIGHT],
  [4.6, NIGHT],
  [5.6, { top: '#151a3e', mid: '#3d3466', low: '#8a5a78', horizon: '#e39a7c', stars: 0.35, planet: 0.85, lights: 0.75, tint: [255, 160, 140, 0.1], water: '#121630' }],
  [6.8, { top: '#2f5590', mid: '#6f8fc4', low: '#d9b4a0', horizon: '#f3d2a6', stars: 0, planet: 0.45, lights: 0.25, tint: [210, 205, 235, 0.16], water: '#1f3557' }],
  [9, { top: '#2f66b0', mid: '#6ea3dc', low: '#a9cdea', horizon: '#d8ebf5', stars: 0, planet: 0.3, lights: 0.06, tint: [178, 206, 240, 0.3], water: '#2a5078' }],
  [15.5, { top: '#2f66b0', mid: '#6ea3dc', low: '#a9cdea', horizon: '#d8ebf5', stars: 0, planet: 0.3, lights: 0.06, tint: [178, 206, 240, 0.3], water: '#2a5078' }],
  [17.6, { top: '#3a5795', mid: '#9a8aa8', low: '#e2a27a', horizon: '#f6c27a', stars: 0, planet: 0.45, lights: 0.35, tint: [255, 185, 120, 0.16], water: '#2c3456' }],
  [19, { top: '#161a44', mid: '#47336a', low: '#9a4f6a', horizon: '#e5876a', stars: 0.45, planet: 0.85, lights: 0.85, tint: [255, 130, 120, 0.08], water: '#111530' }],
  [20.3, NIGHT],
  [24, NIGHT],
];

function hex(h: string): [number, number, number] {
  return [Number.parseInt(h.slice(1, 3), 16), Number.parseInt(h.slice(3, 5), 16), Number.parseInt(h.slice(5, 7), 16)];
}
function mixHex(a: string, b: string, k: number): string {
  const x = hex(a);
  const y = hex(b);
  return `#${x.map((v, i) => Math.round(v + (y[i]! - v) * k).toString(16).padStart(2, '0')).join('')}`;
}
const lerp = (a: number, b: number, k: number) => a + (b - a) * k;

/** Interpolated sky & grade for a fractional hour (0–24). */
export function skyAt(hour: number): SkyLook {
  const h = ((hour % 24) + 24) % 24;
  let i = 0;
  while (i < KEYS.length - 1 && KEYS[i + 1]![0] <= h) i++;
  const [h0, a] = KEYS[i]!;
  const [h1, b] = KEYS[Math.min(i + 1, KEYS.length - 1)]!;
  const k = h1 === h0 ? 0 : (h - h0) / (h1 - h0);
  return {
    top: mixHex(a.top, b.top, k),
    mid: mixHex(a.mid, b.mid, k),
    low: mixHex(a.low, b.low, k),
    horizon: mixHex(a.horizon, b.horizon, k),
    stars: lerp(a.stars, b.stars, k),
    planet: lerp(a.planet, b.planet, k),
    lights: lerp(a.lights, b.lights, k),
    tint: [lerp(a.tint[0], b.tint[0], k), lerp(a.tint[1], b.tint[1], k), lerp(a.tint[2], b.tint[2], k), lerp(a.tint[3], b.tint[3], k)],
    water: mixHex(a.water, b.water, k),
  };
}

/** Stars and the ringed planet on a transparent layer (drawn with variable opacity). */
export function paintCelestial(c: Ctx, which: 'stars' | 'planet') {
  if (which === 'stars') {
    const rand = rng(7);
    for (let i = 0; i < 160; i++) {
      const x = Math.floor(rand() * WORLD_W);
      const y = Math.floor(rand() * 150);
      const b = rand();
      c.fillStyle = b > 0.92 ? '#FFF4D6' : b > 0.7 ? '#A8B5C9' : '#4A5675';
      c.fillRect(x, y, 1, 1);
    }
    return;
  }
  const px = 470;
  const py = 58;
  disc(c, px, py, 17, '#1E2340');
  disc(c, px + 1, py - 1, 16, '#2E3358');
  disc(c, px + 3, py - 3, 13, '#3A406B');
  for (let y = -16; y <= 16; y++) {
    const half = Math.floor(Math.sqrt(16 * 16 - y * y));
    c.fillStyle = 'rgba(232,193,118,0.20)';
    c.fillRect(px + half - 4, py + y, 4, 1);
  }
  for (let i = -34; i <= 34; i++) {
    const y = Math.round(py + i * 0.18 + Math.sqrt(Math.max(0, 1 - (i / 34) ** 2)) * 5);
    if (i > -14 && i < 14 && y < py + 4) continue;
    c.fillStyle = Math.abs(i) > 28 ? 'rgba(232,193,118,0.45)' : 'rgba(232,193,118,0.8)';
    c.fillRect(px + i, y, 1, 1);
  }
}

export const PROMENADE_Y = BASE + 3;
export { disc as drawDisc };
