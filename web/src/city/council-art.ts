/**
 * Original pixel portraits for the AI Council — one distinct researcher per controller, separate
 * from the city's courier sprites so a council seat is never mistaken for a financial courier.
 *   analyst     — the Scholar: spectacles, gold-trimmed robe, an open ledger (deterministic)
 *   ollama      — the Lantern Keeper: hooded, carrying a local lantern (runs on this machine)
 *   claude-code — the Scribe: tall collar and quill (works from your terminal via MCP)
 *   codex       — the Engineer: goggles and shoulder plates
 *   opencode    — the Tinkerer: antenna and tool belt
 */
import { P } from './sprites.ts';

type Grid = readonly string[];
interface Portrait {
  grid: Grid;
  palette: Record<string, string>;
  /** Palette key that flickers (lantern, quill, goggles) */
  glow?: string;
}

const BASE = { K: P.ink, W: P.bone };

export const PORTRAITS: Record<string, Portrait> = {
  analyst: {
    palette: { ...BASE, V: '#2B3A66', A: P.gold, a: P.goldLo, B: '#34558F', b: '#22385F', X: '#E9E2CF', x: P.goldLo },
    grid: [
      '......KKKK......',
      '.....KAAAAK.....',
      '....KAAaaAAK....',
      '...KKKKKKKKKK...',
      '....KWWWWWWK....',
      '....KVVKKVVK....',
      '....KWWWWWWK....',
      '.....KWWWWK.....',
      '....KKBBBBKK....',
      '...KBBBAABBBK...',
      '..KBBBBAABBBBK..',
      '..KBBXXXXXXBBK..',
      '..KBBXxXXxXBBK..',
      '..KBBXXXXXXBBK..',
      '...KBBBAABBBK...',
      '...KbbbbbbbbK...',
      '....KbbKKbbK....',
      '....KKK..KKK....',
    ],
  },
  ollama: {
    glow: 'X',
    palette: { ...BASE, V: P.cyan, A: P.silverLo, a: '#5C6880', B: '#3B4A70', b: '#2A3557', X: P.goldHi },
    grid: [
      '......KKKK......',
      '....KKAAAAKK....',
      '...KAAAAAAAAK...',
      '..KAAKKKKKKAAK..',
      '..KAKWVVVVWKAK..',
      '..KAKWWWWWWKAK..',
      '...KAKKKKKKAK...',
      '...KAAABBAAAK...',
      '..KAAABBBBAAAK..',
      '.KAAABBBBBBAAK..',
      '.KAABBBBBBBBAKK.',
      '.KAABBBBBBBBAKXK',
      '.KAABBBBBBBBAKXK',
      '..KAABBBBBBAAKK.',
      '..KAAAAAAAAAAK..',
      '..KaaaaaaaaaaK..',
      '...KKKK..KKKK...',
      '................',
    ],
  },
  'claude-code': {
    glow: 'X',
    palette: { ...BASE, V: P.violet, A: P.violet, a: P.violetLo, B: '#4A3E7A', b: '#362D5C', X: P.bone },
    grid: [
      '.........KXK....',
      '........KXK.....',
      '.....KKKXKK.....',
      '....KAAAXAAK....',
      '...KAAAAAAAAK...',
      '...KWWWWWWWWK...',
      '...KWVVWWVVWK...',
      '...KWWWWWWWWK...',
      '....KKAAAAKK....',
      '...KAABBBBAAK...',
      '..KBBBBBBBBBBK..',
      '..KBBBBaaBBBBK..',
      '..KBBBBaaBBBBK..',
      '..KBBBBBBBBBBK..',
      '...KbbbbbbbbK...',
      '...KbbbbbbbbK...',
      '....KKK..KKK....',
      '................',
    ],
  },
  codex: {
    glow: 'X',
    palette: { ...BASE, V: P.amber, A: P.amber, a: P.amberLo, B: '#5A4630', b: '#3F3122', X: P.cyan },
    grid: [
      '................',
      '.....KKKKKK.....',
      '....KAAAAAAK....',
      '...KAAAAAAAAK...',
      '..KKXXKKKKXXKK..',
      '..KAXXAAAAXXAK..',
      '...KWWWWWWWWK...',
      '...KWVVVVVVWK...',
      '....KWWWWWWK....',
      '...KKBBBBBBKK...',
      '..KBBBBBBBBBBK..',
      '.KAKBBBaaBBBKAK.',
      '.KAKBBBBBBBBKAK.',
      '..KKBBBBBBBBKK..',
      '...KbbAAAAbbK...',
      '...KbbbKKbbbK...',
      '...KKKK..KKKK...',
      '................',
    ],
  },
  opencode: {
    glow: 'X',
    palette: { ...BASE, V: P.mint, A: P.mint, a: P.mintLo, B: '#2E5446', b: '#213D33', X: P.goldHi },
    grid: [
      '.......KXK......',
      '........K.......',
      '........K.......',
      '.....KKKKKK.....',
      '....KAAAAAAK....',
      '...KAWWWWWWAK...',
      '...KAWVVVVWAK...',
      '...KAWWWWWWAK...',
      '....KKKKKKKK....',
      '...KBBBBBBBBK...',
      '..KBBBBBBBBBBK..',
      '..KBBKBBBBKBBK..',
      '..KBBBBBBBBBBK..',
      '..KaAaAaAaAaAK..',
      '...KbbbbbbbbK...',
      '...KbbbKKbbbK...',
      '...KKKK..KKKK...',
      '................',
    ],
  },
};

/** Kept for compatibility with earlier imports: the controller → accent colour. */
export const CONTROLLER_ART: Record<string, { accent: string }> = {
  analyst: { accent: P.gold },
  ollama: { accent: P.silver },
  'claude-code': { accent: P.violet },
  codex: { accent: P.amber },
  opencode: { accent: P.mint },
};

/** Draw a 24×24 portrait (figure on a plinth with a status light); scale it up with CSS. */
export function drawPortrait(canvas: HTMLCanvasElement, controllerId: string, online: boolean, tick = 0) {
  const art = PORTRAITS[controllerId] ?? PORTRAITS.analyst!;
  const accent = CONTROLLER_ART[controllerId]?.accent ?? P.gold;
  canvas.width = 24;
  canvas.height = 24;
  const c = canvas.getContext('2d')!;
  c.imageSmoothingEnabled = false;
  c.clearRect(0, 0, 24, 24);
  c.fillStyle = '#1C2646';
  c.fillRect(3, 21, 18, 2);
  c.fillStyle = '#2A3557';
  c.fillRect(4, 20, 16, 1);
  c.fillStyle = online ? accent : '#3B4A70';
  c.fillRect(7, 23, 10, 1);
  if (online) {
    c.globalAlpha = 0.14;
    c.fillStyle = accent;
    c.fillRect(5, 2, 14, 18);
    c.globalAlpha = 1;
  }
  const bob = online && tick % 4 === 1 ? -1 : 0;
  const flicker = online && tick % 3 === 2;
  c.globalAlpha = online ? 1 : 0.5;
  art.grid.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      const ch = row[x]!;
      if (ch === '.') continue;
      let col = art.palette[ch];
      if (!col) continue;
      if (flicker && ch === art.glow) col = '#FFFFFF';
      c.fillStyle = col;
      c.fillRect(4 + x, 2 + y + bob, 1, 1);
    }
  });
  c.globalAlpha = 1;
  c.fillStyle = online ? P.mint : P.coral;
  c.fillRect(21, 1, 2, 2);
}
