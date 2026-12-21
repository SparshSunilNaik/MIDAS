/**
 * Original, hand-authored pixel sprites for MIDAS City agents.
 * Each sprite is a character grid; every character maps to a palette colour ('.' = transparent).
 * Bodies and legs are authored separately so walk cycles stay consistent across agents.
 */
import type { AgentKind } from '../../../src/core/city.ts';

export const P = {
  ink: '#070A14',
  night: '#0B1020',
  deep: '#101729',
  glass: '#172037',
  steel: '#2A3557',
  slate: '#3B4A70',
  mist: '#A8B5C9',
  bone: '#F2F0EA',
  gold: '#E8C176',
  goldHi: '#FFE3A3',
  goldLo: '#A8803F',
  cyan: '#74DCEB',
  cyanLo: '#2F7F95',
  violet: '#B8A3F0',
  violetLo: '#6A57A8',
  mint: '#8FE0B6',
  mintLo: '#3E8A6A',
  coral: '#EF9B9B',
  coralLo: '#A35A62',
  amber: '#F0B45C',
  amberLo: '#9C6A2C',
  blue: '#6F9BE8',
  blueLo: '#34558F',
  silver: '#D5DCE8',
  silverLo: '#8793A8',
} as const;

type Grid = readonly string[];

interface AgentArt {
  palette: Record<string, string>;
  body: Grid; // 12 wide × 11 tall (head + torso)
  hover?: boolean; // floats instead of walking
}

// Shared palette keys: K outline, W face plate, V visor, B body, b body shade, A accent, a accent shade, X extra
const LEGS: Record<string, Grid> = {
  stand: ['...KbK.KbK..', '...KKK.KKK..', '............'],
  walk1: ['..KbK...KbK.', '..KKK...KKK.', '............'],
  walk2: ['....KbKbK...', '....KKKKK...', '............'],
  walk3: ['.KbK...KbK..', '.KKK...KKK..', '............'],
  jump: ['..KbK..KbK..', '............', '............'],
};

export type CitizenKind = 'citizen1' | 'citizen2' | 'citizen3';
export type SpriteKind = AgentKind | CitizenKind;

const ART: Record<SpriteKind, AgentArt> = {
  courier: {
    palette: { K: P.ink, W: P.bone, V: P.cyan, B: P.steel, b: P.slate, A: P.gold, a: P.goldLo, X: P.goldHi },
    body: [
      '....KKKK....',
      '...KAAXAK...',
      '..KAAAAAAK..',
      '.KaaaaaaaaK.',
      '..KWVVVVWK..',
      '..KWWWWWWK..',
      '...KKKKKK...',
      '..KBBAaBBK..',
      '.KBBBaBBBBK.',
      '.KbBBBAAAaK.',
      '..KbbbAaaK..',
    ],
  },
  archivist: {
    palette: { K: P.ink, W: P.bone, V: P.gold, B: P.blueLo, b: P.steel, A: P.blue, a: P.blueLo, X: P.bone },
    body: [
      '...KKKKKK...',
      '...KAAAAK...',
      '...KAAAAK...',
      '..KKaaaaKK..',
      '..KWVVVVWK..',
      '..KWWWWWWK..',
      '...KKKKKK...',
      '..KBBBBXXK..',
      '.KBBBBBXXXK.',
      '.KBBBBBXXXK.',
      '..KbbbbbbK..',
    ],
  },
  gardener: {
    palette: { K: P.ink, W: P.bone, V: P.mint, B: P.mintLo, b: '#2E5446', A: P.mint, a: P.mintLo, X: P.cyan },
    body: [
      '.....KAK....',
      '....KAAK....',
      '...KKaKKK...',
      '..KAAAAAAK..',
      '..KWVVVVWK..',
      '..KWWWWWWK..',
      '...KKKKKK...',
      '..KBBBBBBK..',
      '.KBBBBBBBKXK',
      '.KbBBBBBBKXK',
      '..KbbbbbbKK.',
    ],
  },
  analyst: {
    palette: { K: P.ink, W: P.bone, V: P.violet, B: P.violetLo, b: '#4A3E7A', A: P.violet, a: P.violetLo, X: P.cyan },
    body: [
      '...KKKKKK...',
      '..KAAAAAAK..',
      '.KAAaaaaAAK.',
      '.KAKWVVWKAK.',
      '.KAKWWWWKAK.',
      '..KAKKKKAK..',
      '...KKKKKK...',
      '..KBBBBBBK..',
      '.KBBBBBBBBK.',
      '.KbBBBBBBbK.',
      '..KbbbbbbK..',
    ],
  },
  inspector: {
    palette: { K: P.ink, W: P.bone, V: P.amber, B: '#5A4630', b: '#3F3122', A: P.amber, a: P.amberLo, X: P.cyan },
    body: [
      '....KKKK....',
      '...KAAAAK...',
      '.KKaaaaaaKK.',
      'KAAAAAAAAAAK',
      '..KWVVVVWK..',
      '..KWWWWWWK..',
      '...KKKKKK...',
      '..KBBBBBBKK.',
      '.KBBBBBBKXXK',
      '.KbBBBBBKXXK',
      '..KbbbbbbKK.',
    ],
  },
  researcher: {
    hover: true,
    palette: { K: P.ink, W: P.bone, V: P.cyan, B: P.silverLo, b: '#5C6880', A: P.silver, a: P.silverLo, X: P.violet },
    body: [
      '.....KK.....',
      '.....KXK....',
      '...KKKKKK...',
      '..KAAAAAAK..',
      '.KAWVVVVWAK.',
      '.KAWWWWWWAK.',
      '..KAAAAAAK..',
      '...KBBBBK...',
      '..KBaBBaBK..',
      '...KBBBBK...',
      '....KbbK....',
    ],
  },
  // ---- ambient residents: muted palettes, dim visors, no parcels — clearly not couriers
  citizen1: {
    palette: { K: P.ink, W: '#B9C2CC', V: '#7F95A6', B: '#3C4F66', b: '#2C3A4E', A: '#5E7C8A', a: '#465E6B', X: '#6B5B4A' },
    body: [
      '....KKKK....',
      '...KAAAAK...',
      '..KAAAAAAK..',
      '..KWVVVVWK..',
      '..KWWWWWWK..',
      '...KKKKKK...',
      '..KBBBBBBK..',
      '.KBBBBBBBKX.',
      '.KBBBBBBBKX.',
      '.KbBBBBBbKK.',
      '..KbbbbbbK..',
    ],
  },
  citizen2: {
    palette: { K: P.ink, W: '#C8C0B4', V: '#8C8478', B: '#4A3E5C', b: '#382F47', A: '#8A6F55', a: '#6A5440', X: '#C9C2B0' },
    body: [
      '...KKKKKK...',
      '..KAAAAAAK..',
      '.KKKKKKKKKK.',
      '..KWVVVVWK..',
      '..KWWWWWWK..',
      '...KKKKKK...',
      '..KBXXXXBK..',
      '.KBBXXXXBBK.',
      '.KBBXXXXBBK.',
      '.KbBXXXXBbK.',
      '..KbbbbbbK..',
    ],
  },
  citizen3: {
    palette: { K: P.ink, W: '#AEB6C2', V: '#7C8796', B: '#5A5070', b: '#433B56', A: '#7A8A9A', a: '#5C6A78', X: '#8A6A44' },
    body: [
      '.....K......',
      '....KAK.....',
      '...KKKKK....',
      '..KAAAAAK...',
      '..KWVVVWK...',
      '..KWWWWWK...',
      '...KKKKK....',
      '..KBBBBBK.X.',
      '.KBBBBBBBKX.',
      '.KbBBBBBbKX.',
      '..KbbbbbK.X.',
    ],
  },
};

export type Pose = 'stand' | 'walk1' | 'walk2' | 'walk3' | 'jump' | 'hover';

export const SPRITE_W = 12;
export const SPRITE_H = 14;

function paint(ctx: CanvasRenderingContext2D, grid: Grid, palette: Record<string, string>, ox: number, oy: number) {
  for (let y = 0; y < grid.length; y++) {
    const row = grid[y]!;
    for (let x = 0; x < row.length; x++) {
      const ch = row[x]!;
      if (ch === '.') continue;
      const col = palette[ch];
      if (!col) continue;
      ctx.fillStyle = col;
      ctx.fillRect(ox + x, oy + y, 1, 1);
    }
  }
}

const POSES: Pose[] = ['stand', 'walk1', 'walk2', 'walk3', 'jump', 'hover'];

/** Pre-render every agent × pose × facing into one atlas canvas (sprite batching). */
export function buildAgentAtlas(): { canvas: HTMLCanvasElement; frame: (kind: SpriteKind, pose: Pose, flip: boolean) => [number, number] } {
  const kinds = Object.keys(ART) as SpriteKind[];
  const canvas = document.createElement('canvas');
  canvas.width = SPRITE_W * POSES.length * 2;
  canvas.height = SPRITE_H * kinds.length;
  const ctx = canvas.getContext('2d')!;
  kinds.forEach((kind, ki) => {
    const art = ART[kind];
    POSES.forEach((pose, pi) => {
      for (const flip of [false, true]) {
        const ox = (pi * 2 + (flip ? 1 : 0)) * SPRITE_W;
        const oy = ki * SPRITE_H;
        ctx.save();
        if (flip) {
          ctx.translate(ox * 2 + SPRITE_W, 0);
          ctx.scale(-1, 1);
        }
        const bob = pose === 'walk1' || pose === 'walk3' ? 1 : pose === 'jump' ? -1 : 0;
        if (art.hover || pose === 'hover') {
          paint(ctx, art.body, art.palette, ox, oy + 1 + (pose === 'walk2' ? 1 : 0));
          // thruster glow instead of legs
          ctx.fillStyle = P.cyan;
          ctx.fillRect(ox + 5, oy + 12, 2, 1);
          ctx.fillStyle = P.cyanLo;
          ctx.fillRect(ox + 4, oy + 13, 4, 1);
        } else {
          paint(ctx, art.body, art.palette, ox, oy + 1 + bob);
          const legs = LEGS[pose]!;
          paint(ctx, legs, art.palette, ox, oy + 11 + (pose === 'jump' ? -1 : 0));
        }
        ctx.restore();
      }
    });
  });
  return {
    canvas,
    frame: (kind, pose, flip) => [(POSES.indexOf(pose) * 2 + (flip ? 1 : 0)) * SPRITE_W, kinds.indexOf(kind) * SPRITE_H],
  };
}

/** Parcel colours per journey type. */
export const PARCEL: Record<string, [string, string]> = {
  gold: [P.gold, P.goldHi],
  coral: [P.coral, '#FFD0D0'],
  blue: [P.blue, '#CFE0FF'],
  green: [P.mint, '#D9FFEA'],
  violet: [P.violet, '#E6DCFF'],
  amber: [P.amber, '#FFE1B0'],
  silver: [P.silver, '#FFFFFF'],
};

export const AGENT_ACCENT: Record<AgentKind, string> = {
  courier: P.gold,
  archivist: P.blue,
  gardener: P.mint,
  analyst: P.violet,
  inspector: P.amber,
  researcher: P.silver,
};

/** Parcel silhouette per courier type, so each agent's cargo is recognisable at a glance. */
export const PARCEL_SHAPE: Record<AgentKind, 'box' | 'scroll' | 'pouch' | 'orb' | 'clipboard' | 'folio'> = {
  courier: 'box',
  archivist: 'scroll',
  gardener: 'pouch',
  analyst: 'orb',
  inspector: 'clipboard',
  researcher: 'folio',
};
