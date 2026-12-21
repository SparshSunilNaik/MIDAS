/** Pixel portraits for AI Council controllers, rendered from the shared agent atlas. */
import type { AgentKind } from '../../../src/core/city.ts';
import { buildAgentAtlas, P } from './sprites.ts';

let atlas: ReturnType<typeof buildAgentAtlas> | null = null;

export const CONTROLLER_ART: Record<string, { kind: AgentKind; accent: string }> = {
  analyst: { kind: 'archivist', accent: P.blue },
  ollama: { kind: 'researcher', accent: P.silver },
  'claude-code': { kind: 'analyst', accent: P.violet },
  codex: { kind: 'inspector', accent: P.amber },
  opencode: { kind: 'gardener', accent: P.mint },
};

/** Draw a 24×24 pixel portrait (sprite on a small plinth with a status light), scaled by CSS. */
export function drawPortrait(canvas: HTMLCanvasElement, controllerId: string, online: boolean, tick = 0) {
  atlas ??= buildAgentAtlas();
  const art = CONTROLLER_ART[controllerId] ?? CONTROLLER_ART.analyst!;
  canvas.width = 24;
  canvas.height = 24;
  const c = canvas.getContext('2d')!;
  c.imageSmoothingEnabled = false;
  c.clearRect(0, 0, 24, 24);
  // plinth
  c.fillStyle = '#1C2646';
  c.fillRect(4, 20, 16, 2);
  c.fillStyle = '#2A3557';
  c.fillRect(5, 19, 14, 1);
  c.fillStyle = online ? art.accent : '#3B4A70';
  c.fillRect(7, 22, 10, 1);
  // halo
  if (online) {
    c.globalAlpha = 0.16;
    c.fillStyle = art.accent;
    c.fillRect(6, 3, 12, 16);
    c.globalAlpha = 1;
  }
  const pose = art.kind === 'researcher' ? (tick % 2 ? 'hover' : 'walk2') : 'stand';
  const [sx, sy] = atlas.frame(art.kind, pose, false);
  c.globalAlpha = online ? 1 : 0.5;
  c.drawImage(atlas.canvas, sx, sy, 12, 14, 6, 5 + (art.kind === 'researcher' && tick % 2 ? -1 : 0), 12, 14);
  c.globalAlpha = 1;
  // status light
  c.fillStyle = online ? P.mint : P.coral;
  c.fillRect(20, 2, 2, 2);
}
