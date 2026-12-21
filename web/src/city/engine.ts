/**
 * MIDAS City renderer (Canvas 2D, original pixel art).
 *
 * Truthfulness contract:
 *  - An agent dispatched for a *pending* request waits at its origin. It only travels and
 *    shows a delivery once `confirm()` is called with the persisted event — i.e. after the
 *    ledger has committed. `fail()` stops it, shows "!" and sends it home.
 *  - Replays are visually labelled and never touch the API.
 *  - The renderer holds no balances; it only draws the CityState it is given.
 *
 * Performance: static layers are pre-rendered once; each frame composes a 1024×320 world
 * buffer and blits it with nearest-neighbour scaling. Live journeys run at display rate;
 * the idle city drops to ~8 fps; paused, hidden or reduced-motion cities stop the loop.
 */
import type { AgentKind, District, Journey } from '../../../src/core/city.ts';
import { AGENT_ACCENT, buildAgentAtlas, P, PARCEL, type Pose } from './sprites.ts';
import {
  BASE,
  BUILDINGS,
  type CityState,
  DEFAULT_STATE,
  doorX,
  LANE_Y,
  paintGround,
  paintLamps,
  paintSkyline,
  paintSky,
  WATER_Y,
  WORLD_H,
  WORLD_W,
  rng,
} from './world.ts';

export type AgentPhase = 'emerging' | 'waiting' | 'toLane' | 'walking' | 'toDoor' | 'delivering' | 'entering' | 'failing' | 'done';

export interface AgentMeta {
  label: string;
  amountText?: string | null;
  eventId?: string | null;
  entryId?: string | null;
  replay?: boolean;
  simulated?: boolean;
  description?: string | null;
}

export interface Agent extends AgentMeta {
  id: string;
  kind: AgentKind;
  journey: Journey;
  x: number;
  y: number;
  phase: AgentPhase;
  phaseT: number; // ms in phase
  facingLeft: boolean;
  carrying: boolean;
  failMessage?: string;
  createdAt: number;
}

export interface AgentHandle {
  id: string;
  confirm(meta: Partial<AgentMeta>): void;
  fail(message: string): void;
}

export type Selection = { kind: 'building'; district: District } | { kind: 'agent'; id: string } | null;

export interface OverlayItem {
  key: string;
  x: number; // css px within canvas
  y: number;
  visible: boolean;
}

interface Options {
  onSelect?: (s: Selection) => void;
  onOverlay?: (items: OverlayItem[]) => void;
  onAgentsChanged?: (agents: Agent[]) => void;
}

const WALK_SPEED = 64; // world px per second at 1×
const MAX_ACTIVE = 7;
const MAX_QUEUE = 40;

export class CityEngine {
  canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private frame: HTMLCanvasElement;
  private fctx: CanvasRenderingContext2D;
  private layers!: { sky: HTMLCanvasElement; far: HTMLCanvasElement; mid: HTMLCanvasElement; ground: HTMLCanvasElement; buildings: HTMLCanvasElement; reflect: HTMLCanvasElement };
  private atlas = buildAgentAtlas();
  private state: CityState = DEFAULT_STATE;
  private agents: Agent[] = [];
  private queue: { journey: Journey; meta: AgentMeta; pending: boolean; id: string }[] = [];
  private seq = 0;
  private opts: Options;

  camX = 260;
  camY = 9999;
  zoom = 4;
  private targetCamX: number | null = null;
  private followId: string | null = null;
  selected: Selection = null;

  speed = 1;
  paused = false;
  reducedMotion = false;
  private hidden = false;
  private raf = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private last = 0;
  private t = 0; // animation clock (ms), only advances while running
  private dirty = true;
  private destroyed = false;
  frameTimes: number[] = [];

  constructor(canvas: HTMLCanvasElement, opts: Options = {}) {
    this.canvas = canvas;
    this.opts = opts;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('Canvas 2D not available');
    this.ctx = ctx;
    this.frame = document.createElement('canvas');
    this.frame.width = WORLD_W;
    this.frame.height = WORLD_H;
    this.fctx = this.frame.getContext('2d')!;
    this.buildStaticLayers();
    this.bindInput();
    document.addEventListener('visibilitychange', this.onVisibility);
    this.resize();
  }

  // ------------------------------------------------------------------------- layers
  private mk(w: number, h: number) {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return c;
  }

  private buildStaticLayers() {
    const sky = this.mk(WORLD_W, WORLD_H);
    paintSky(sky.getContext('2d')!);
    const far = this.mk(WORLD_W + 420, WORLD_H);
    paintSkyline(far.getContext('2d')!, far.width, 3, '#0C1226', '#151D38', 'rgba(232,193,118,0.30)', 0.07, 40, 120);
    const mid = this.mk(WORLD_W + 240, WORLD_H);
    paintSkyline(mid.getContext('2d')!, mid.width, 5, '#10172E', '#1C2646', 'rgba(232,193,118,0.45)', 0.12, 24, 84);
    const ground = this.mk(WORLD_W, WORLD_H);
    paintGround(ground.getContext('2d')!);
    const buildings = this.mk(WORLD_W, WORLD_H);
    const reflect = this.mk(WORLD_W, WORLD_H);
    this.layers = { sky, far, mid, ground, buildings, reflect };
    this.paintBuildings();
  }

  private paintBuildings() {
    const c = this.layers.buildings.getContext('2d')!;
    c.clearRect(0, 0, WORLD_W, WORLD_H);
    for (const b of BUILDINGS) {
      c.save();
      c.translate(b.x, BASE - b.h);
      b.paint(c, this.state);
      c.restore();
    }
    // reflection source: mid skyline + buildings, pre-darkened
    const rc = this.layers.reflect.getContext('2d')!;
    rc.clearRect(0, 0, WORLD_W, WORLD_H);
    rc.drawImage(this.layers.mid, 0, 0);
    rc.drawImage(this.layers.buildings, 0, 0);
    rc.globalCompositeOperation = 'source-atop';
    rc.fillStyle = 'rgba(6,10,24,0.55)';
    rc.fillRect(0, 0, WORLD_W, WORLD_H);
    rc.globalCompositeOperation = 'source-over';
    this.dirty = true;
  }

  setState(s: CityState) {
    this.state = s;
    this.paintBuildings();
    this.kick();
  }

  // ------------------------------------------------------------------------- camera
  resize() {
    // Pixel art needs no retina backing store: render at CSS resolution and let the browser
    // upscale with image-rendering: pixelated (4× fewer pixels to raster on 2× displays).
    const dpr = 1;
    const rect = this.canvas.getBoundingClientRect();
    const w = Math.max(1, Math.round(rect.width * dpr));
    const h = Math.max(1, Math.round(rect.height * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    this.ctx.imageSmoothingEnabled = false;
    if (!this.userZoomed) this.zoom = this.defaultZoom();
    this.clampCam();
    this.dirty = true;
    this.kick();
  }

  private userZoomed = false;

  /** Show roughly 800 world px across; never leave more than ~60% extra sky above the world. */
  defaultZoom() {
    const byWidth = Math.round(this.canvas.width / 760);
    const minForHeight = Math.ceil(this.canvas.height / (WORLD_H * 2.2));
    return Math.max(2, Math.min(8, Math.max(byWidth, minForHeight)));
  }

  get viewW() {
    return this.canvas.width / this.zoom;
  }
  get viewH() {
    return this.canvas.height / this.zoom;
  }

  private clampCam() {
    const maxX = WORLD_W - this.viewW;
    const maxY = WORLD_H - this.viewH;
    this.camX = maxX < 0 ? maxX / 2 : Math.min(Math.max(this.camX, 0), maxX);
    // keep the waterline/boulevard in view: anchor to the bottom when cropping vertically
    this.camY = maxY < 0 ? maxY : Math.min(Math.max(this.camY, 0), maxY);
  }

  zoomBy(dir: 1 | -1, anchorCss?: { x: number; y: number }) {
    const old = this.zoom;
    const next = Math.max(2, Math.min(10, old + dir));
    if (next === old) return;
    const dpr = this.canvas.width / Math.max(1, this.canvas.getBoundingClientRect().width);
    const ax = anchorCss ? anchorCss.x * dpr : this.canvas.width / 2;
    const ay = anchorCss ? anchorCss.y * dpr : this.canvas.height / 2;
    const wx = this.camX + ax / old;
    const wy = this.camY + ay / old;
    this.zoom = next;
    this.userZoomed = true;
    this.camX = wx - ax / next;
    this.camY = wy - ay / next;
    this.clampCam();
    this.dirty = true;
    this.kick();
  }

  resetView() {
    this.userZoomed = false;
    this.zoom = this.defaultZoom();
    this.camY = WORLD_H;
    this.focusX(this.viewW >= 760 ? 372 : 300, false);
  }

  focusX(x: number, smooth = true) {
    const target = x - this.viewW / 2;
    if (smooth && !this.reducedMotion) this.targetCamX = target;
    else {
      this.camX = target;
      this.targetCamX = null;
    }
    this.clampCam();
    this.dirty = true;
    this.kick();
  }

  focusDistrict(d: District) {
    this.focusX(doorX(d));
  }

  follow(id: string | null) {
    this.followId = id;
    this.kick();
  }

  get following() {
    return this.followId;
  }

  pan(dxWorld: number) {
    this.followId = null;
    this.targetCamX = null;
    this.camX += dxWorld;
    this.clampCam();
    this.dirty = true;
    this.kick();
  }

  worldToCss(x: number, y: number) {
    const dpr = this.canvas.width / Math.max(1, this.canvas.getBoundingClientRect().width);
    return { x: ((x - this.camX) * this.zoom) / dpr, y: ((y - this.camY) * this.zoom) / dpr };
  }

  // ------------------------------------------------------------------------- agents
  dispatch(journey: Journey, meta: AgentMeta, pending: boolean): AgentHandle {
    const id = `agent-${++this.seq}`;
    const active = this.agents.filter((a) => a.phase !== 'done');
    if (active.length >= MAX_ACTIVE && !pending) {
      this.queue.push({ journey, meta, pending, id });
      if (this.queue.length > MAX_QUEUE) this.queue.splice(0, this.queue.length - MAX_QUEUE);
    } else {
      this.spawn(id, journey, meta, pending);
    }
    this.kick();
    return {
      id,
      confirm: (m) => {
        const a = this.agents.find((x) => x.id === id);
        if (!a) return;
        Object.assign(a, m);
        if (a.phase === 'waiting' || a.phase === 'emerging') this.startJourney(a);
        this.changed();
      },
      fail: (message) => {
        const a = this.agents.find((x) => x.id === id);
        if (!a) return;
        a.failMessage = message;
        a.phase = 'failing';
        a.phaseT = 0;
        a.carrying = false;
        this.changed();
      },
    };
  }

  private spawn(id: string, journey: Journey, meta: AgentMeta, pending: boolean) {
    const x = doorX(journey.from);
    const a: Agent = {
      ...meta,
      id,
      kind: journey.agent,
      journey,
      x,
      y: BASE + 2,
      phase: 'emerging',
      phaseT: 0,
      facingLeft: doorX(journey.to) < x,
      carrying: true,
      createdAt: Date.now(),
    };
    this.agents.push(a);
    if (!pending) this.startJourney(a);
    else a.phase = 'waiting';
    if (this.reducedMotion && !pending) {
      // non-animated confirmation: appear at the destination with a delivered marker
      a.x = doorX(journey.to);
      a.y = BASE + 2;
      a.phase = 'delivering';
      a.carrying = false;
    }
    this.changed();
  }

  private startJourney(a: Agent) {
    if (this.reducedMotion) {
      a.x = doorX(a.journey.to);
      a.y = BASE + 2;
      a.phase = 'delivering';
      a.phaseT = 0;
      a.carrying = false;
      return;
    }
    a.phase = a.journey.from === a.journey.to ? 'toDoor' : 'toLane';
    a.phaseT = 0;
  }

  private changed() {
    this.dirty = true;
    this.opts.onAgentsChanged?.(this.agentList());
    this.kick();
  }

  agentList(): Agent[] {
    return this.agents.filter((a) => a.phase !== 'done');
  }

  agent(id: string) {
    return this.agents.find((a) => a.id === id) ?? null;
  }

  private update(dt: number) {
    const sdt = dt * this.speed;
    let changed = false;
    for (const a of this.agents) {
      if (a.phase === 'done') continue;
      a.phaseT += sdt;
      const step = (WALK_SPEED * sdt) / 1000;
      const destX = doorX(a.journey.to);
      switch (a.phase) {
        case 'emerging':
          if (a.phaseT > 350) {
            a.phase = 'toLane';
            a.phaseT = 0;
          }
          break;
        case 'waiting':
          break;
        case 'toLane':
          a.y = Math.min(LANE_Y, a.y + step * 0.8);
          if (a.y >= LANE_Y) {
            a.phase = 'walking';
            a.phaseT = 0;
          }
          break;
        case 'walking': {
          const dx = destX - a.x;
          a.facingLeft = dx < 0;
          if (Math.abs(dx) <= step) {
            a.x = destX;
            a.phase = 'toDoor';
            a.phaseT = 0;
          } else a.x += Math.sign(dx) * step;
          break;
        }
        case 'toDoor':
          a.x = destX;
          a.y = Math.max(BASE + 2, a.y - step * 0.8);
          if (a.y <= BASE + 2) {
            a.phase = 'delivering';
            a.phaseT = 0;
            a.carrying = false;
            changed = true;
          }
          break;
        case 'delivering':
          if (a.phaseT > (this.reducedMotion ? 2600 : 1300)) {
            a.phase = 'entering';
            a.phaseT = 0;
          }
          break;
        case 'failing':
          if (a.phaseT > 1800) {
            a.phase = 'entering';
            a.phaseT = 0;
          }
          break;
        case 'entering':
          if (a.phaseT > 400) {
            a.phase = 'done';
            changed = true;
          }
          break;
        default:
          break;
      }
    }
    if (changed || this.agents.some((a) => a.phase === 'done')) {
      const before = this.agents.length;
      this.agents = this.agents.filter((a) => a.phase !== 'done');
      if (this.agents.length !== before || changed) {
        while (this.queue.length && this.agents.length < MAX_ACTIVE) {
          const q = this.queue.shift()!;
          this.spawn(q.id, q.journey, q.meta, q.pending);
        }
        this.opts.onAgentsChanged?.(this.agentList());
      }
    }
    // camera follow / smooth focus
    if (this.followId) {
      const a = this.agent(this.followId);
      if (a) this.targetCamX = a.x - this.viewW / 2;
      else this.followId = null;
    }
    if (this.targetCamX !== null) {
      const d = this.targetCamX - this.camX;
      if (Math.abs(d) < 0.5) {
        this.camX = this.targetCamX;
        if (!this.followId) this.targetCamX = null;
      } else this.camX += d * Math.min(1, dt / 220);
      this.clampCam();
    }
  }

  // ------------------------------------------------------------------------- loop
  private onVisibility = () => {
    this.hidden = document.hidden;
    if (!this.hidden) {
      this.last = performance.now();
      this.kick();
    }
  };

  setPaused(p: boolean) {
    this.paused = p;
    this.dirty = true;
    this.kick();
  }

  setSpeed(s: number) {
    this.speed = s;
  }

  setReducedMotion(r: boolean) {
    this.reducedMotion = r;
    if (r) {
      for (const a of this.agents) if (a.phase !== 'waiting' && a.phase !== 'failing') this.startJourney(a);
    }
    this.dirty = true;
    this.kick();
  }

  private busy() {
    return this.agents.some((a) => a.phase !== 'waiting') || this.targetCamX !== null || this.followId !== null;
  }

  /** Ensure exactly one frame is scheduled when there is something to draw. */
  kick() {
    if (this.destroyed || this.raf || this.timer) return;
    if (this.hidden) return;
    const animate = !this.paused && !this.reducedMotion;
    if (animate && this.busy()) {
      this.raf = requestAnimationFrame(this.tick);
    } else if (animate) {
      this.timer = setTimeout(() => {
        this.timer = null;
        this.raf = requestAnimationFrame(this.tick);
      }, 1000 / 8);
    } else if (this.dirty || this.agents.length) {
      // static mode: draw on demand only; keep reduced-motion markers timing out
      this.raf = requestAnimationFrame(this.tick);
    }
  }

  private tick = (now: number) => {
    this.raf = 0;
    if (this.destroyed) return;
    const dt = this.last ? Math.min(now - this.last, 100) : 16;
    this.last = now;
    const animate = !this.paused && !this.reducedMotion;
    if (animate) this.t += dt;
    if (!this.paused) this.update(dt);
    const t0 = performance.now();
    this.render();
    this.frameTimes.push(performance.now() - t0);
    if (this.frameTimes.length > 240) this.frameTimes.shift();
    this.dirty = false;
    if (!animate && this.agents.length && !this.paused) {
      // reduced motion: wake occasionally to retire delivered markers
      this.timer = setTimeout(() => {
        this.timer = null;
        this.kick();
      }, 500);
      return;
    }
    this.kick();
  };

  /** Render one frame immediately (used for screenshots and static mode). */
  renderNow() {
    this.render();
  }

  // ------------------------------------------------------------------------- drawing
  private render() {
    const f = this.fctx;
    const t = this.t;
    const L = this.layers;
    f.imageSmoothingEnabled = false;
    f.drawImage(L.sky, 0, 0);
    // twinkle
    if (!this.reducedMotion) {
      const rand = rng(Math.floor(t / 600));
      for (let i = 0; i < 8; i++) {
        f.fillStyle = '#FFF4D6';
        f.fillRect(Math.floor(rand() * WORLD_W), Math.floor(rand() * 140), 1, 1);
      }
    }
    // parallax skylines (offset proportional to camera position)
    f.drawImage(L.far, Math.round(this.camX * 0.65) - 200, 0);
    this.drawTraffic(f, t);
    f.drawImage(L.mid, Math.round(this.camX * 0.35) - 120, 0);
    f.drawImage(L.ground, 0, 0);
    f.drawImage(L.buildings, 0, 0);
    for (const b of BUILDINGS) b.glow?.call(b, f, t, this.state, b.x, BASE - b.h);
    paintLamps(f, t);
    this.drawSelection(f, t);
    this.drawResidents(f, t);
    const sorted = [...this.agents].sort((a, b) => a.y - b.y);
    for (const a of sorted) this.drawAgent(f, a, t);
    this.drawWater(f, t);
    // blit to screen
    const c = this.ctx;
    c.imageSmoothingEnabled = false;
    c.fillStyle = '#04060E';
    c.fillRect(0, 0, this.canvas.width, this.canvas.height);
    const sx = this.camX;
    const sy = this.camY;
    c.drawImage(this.frame, sx, sy, this.viewW, this.viewH, 0, 0, this.canvas.width, this.canvas.height);
    this.emitOverlay();
  }

  private drawTraffic(f: CanvasRenderingContext2D, t: number) {
    const lanes = [96, 112, 131, 150];
    for (let i = 0; i < 9; i++) {
      const lane = lanes[i % lanes.length]!;
      const dir = i % 2 ? -1 : 1;
      const speed = 0.012 + (i % 3) * 0.006;
      const span = WORLD_W + 160;
      let x = ((t * speed * dir + i * 173) % span + span) % span - 80;
      x = Math.round(x + this.camX * 0.5);
      const col = i % 3 === 0 ? P.coral : i % 3 === 1 ? P.cyan : P.goldHi;
      f.globalAlpha = 0.35;
      f.fillStyle = col;
      f.fillRect(dir > 0 ? x - 6 : x + 3, lane, 6, 1);
      f.globalAlpha = 1;
      f.fillStyle = '#1C2646';
      f.fillRect(x, lane - 1, 3, 2);
      f.fillStyle = col;
      f.fillRect(dir > 0 ? x + 2 : x, lane, 1, 1);
    }
  }

  private drawWater(f: CanvasRenderingContext2D, t: number) {
    f.fillStyle = '#060A17';
    f.fillRect(0, WATER_Y, WORLD_W, WORLD_H - WATER_Y);
    const still = this.reducedMotion || this.paused;
    for (let y = WATER_Y; y < WORLD_H; y++) {
      const depth = y - WATER_Y;
      const src = BASE - 2 - Math.floor(depth * 1.25);
      if (src < 0) break;
      const dx = still ? 0 : Math.round(Math.sin(t / 650 + depth * 0.9) * (0.6 + depth / 22));
      f.globalAlpha = Math.max(0.08, 0.5 - depth / 90);
      f.drawImage(this.layers.reflect, 0, src, WORLD_W, 1, dx, y, WORLD_W, 1);
    }
    f.globalAlpha = 1;
    // specular glints
    if (!still) {
      const rand = rng(Math.floor(t / 420));
      for (let i = 0; i < 14; i++) {
        f.fillStyle = i % 4 === 0 ? 'rgba(232,193,118,0.5)' : 'rgba(116,220,235,0.35)';
        f.fillRect(Math.floor(rand() * WORLD_W), WATER_Y + 3 + Math.floor(rand() * 50), 2 + Math.floor(rand() * 3), 1);
      }
    }
  }

  private drawResidents(f: CanvasRenderingContext2D, t: number) {
    const council = BUILDINGS.find((b) => b.district === 'council')!;
    const roles: AgentKind[] = ['analyst', 'archivist', 'inspector', 'researcher'];
    roles.forEach((kind, i) => {
      const x = council.x + [22, 38, 80, 96][i]!;
      const online = this.state.councilOnline[i] ?? false;
      const bob = this.reducedMotion ? 0 : Math.round(Math.sin(t / 500 + i) * 0.6);
      const [sx, sy] = this.atlas.frame(kind, kind === 'researcher' ? 'hover' : 'stand', i < 2);
      f.globalAlpha = online ? 1 : 0.45;
      f.drawImage(this.atlas.canvas, sx, sy, 12, 14, x - 6, BASE - 14 + bob - (kind === 'researcher' ? 2 : 0), 12, 14);
      f.globalAlpha = 1;
      f.fillStyle = online ? P.mint : '#3B4A70';
      f.fillRect(x, BASE - 17 + bob, 1, 1);
    });
  }

  private drawSelection(f: CanvasRenderingContext2D, t: number) {
    if (this.selected?.kind !== 'building') return;
    const d = this.selected.district;
    const b = BUILDINGS.find((x) => x.district === d);
    if (!b) return;
    const x0 = b.x - 3;
    const y0 = BASE - b.h - 3;
    const x1 = b.x + b.w + 2;
    const y1 = BASE + 1;
    const on = this.reducedMotion || Math.floor(t / 500) % 2 === 0;
    f.fillStyle = on ? P.gold : P.goldLo;
    for (const [x, y, dx, dy] of [
      [x0, y0, 1, 1],
      [x1, y0, -1, 1],
      [x0, y1, 1, -1],
      [x1, y1, -1, -1],
    ] as const) {
      f.fillRect(Math.min(x, x + dx * 4), y, 5, 1);
      f.fillRect(x, Math.min(y, y + dy * 4), 1, 5);
    }
  }

  private drawAgent(f: CanvasRenderingContext2D, a: Agent, t: number) {
    let alpha = 1;
    if (a.phase === 'emerging') alpha = Math.min(1, a.phaseT / 350);
    if (a.phase === 'entering') alpha = Math.max(0, 1 - a.phaseT / 400);
    const walking = a.phase === 'walking' || a.phase === 'toLane' || a.phase === 'toDoor';
    let pose: Pose = 'stand';
    if (walking && !this.reducedMotion) {
      const cyc = Math.floor(a.phaseT / 110) % 4;
      pose = (['walk1', 'stand', 'walk3', 'walk2'] as const)[cyc]!;
    }
    if (a.phase === 'delivering' && !this.reducedMotion) pose = Math.floor(a.phaseT / 160) % 2 ? 'jump' : 'stand';
    if (a.kind === 'researcher') pose = Math.floor(t / 300) % 2 ? 'hover' : 'walk2';
    let x = Math.round(a.x);
    const y = Math.round(a.y);
    if (a.phase === 'failing' && !this.reducedMotion && a.phaseT < 600) x += Math.floor(a.phaseT / 60) % 2 ? 1 : -1;
    const [sx, sy] = this.atlas.frame(a.kind, pose, a.facingLeft);
    f.globalAlpha = alpha;
    // shadow / selection ring
    const sel = this.selected?.kind === 'agent' && this.selected.id === a.id;
    f.fillStyle = sel ? P.gold : 'rgba(0,0,0,0.45)';
    f.fillRect(x - 4, y, 9, 1);
    if (sel) {
      f.fillRect(x - 5, y - 1, 1, 1);
      f.fillRect(x + 5, y - 1, 1, 1);
    }
    f.drawImage(this.atlas.canvas, sx, sy, 12, 14, x - 6, y - 14, 12, 14);
    // parcel
    if (a.carrying) {
      const [c1, c2] = PARCEL[a.journey.parcel] ?? PARCEL.gold!;
      const py = y - 19 + (pose === 'walk1' || pose === 'walk3' ? 1 : 0);
      const pulse = a.phase === 'waiting' && !this.reducedMotion ? (Math.floor(t / 400) % 2 ? 0.25 : 0.12) : 0.18;
      f.globalAlpha = alpha * pulse;
      f.fillStyle = c1;
      f.fillRect(x - 4, py - 2, 9, 7);
      f.globalAlpha = alpha;
      f.fillStyle = P.ink;
      f.fillRect(x - 3, py - 1, 7, 5);
      f.fillStyle = c1;
      f.fillRect(x - 2, py, 5, 3);
      f.fillStyle = c2;
      f.fillRect(x, py, 1, 3);
      f.fillRect(x - 2, py + 1, 5, 1);
    }
    // bubbles
    const by = y - (a.carrying ? 27 : 21);
    if (a.phase === 'waiting') this.bubble(f, x, by, P.mist, 'dots', t);
    else if (a.phase === 'delivering') {
      this.bubble(f, x, by, P.mint, 'check', t);
      if (!this.reducedMotion) {
        const k = a.phaseT / 1300;
        const acc = AGENT_ACCENT[a.kind];
        for (let i = 0; i < 6; i++) {
          const ang = (i / 6) * Math.PI * 2;
          f.fillStyle = i % 2 ? acc : P.goldHi;
          f.globalAlpha = alpha * Math.max(0, 1 - k);
          f.fillRect(Math.round(x + Math.cos(ang) * (4 + k * 10)), Math.round(y - 8 + Math.sin(ang) * (3 + k * 7)), 1, 1);
        }
        f.globalAlpha = alpha;
      }
    } else if (a.phase === 'failing') this.bubble(f, x, by, P.coral, 'bang', t);
    f.globalAlpha = 1;
  }

  private bubble(f: CanvasRenderingContext2D, x: number, y: number, col: string, glyph: 'dots' | 'check' | 'bang', t: number) {
    f.fillStyle = P.ink;
    f.fillRect(x - 5, y - 6, 11, 8);
    f.fillStyle = '#F2F0EA';
    f.fillRect(x - 4, y - 5, 9, 6);
    f.fillRect(x - 1, y + 1, 2, 1);
    f.fillStyle = col === P.mist ? '#3B4A70' : col;
    if (glyph === 'dots') {
      const n = this.reducedMotion ? 3 : (Math.floor(t / 300) % 3) + 1;
      for (let i = 0; i < n; i++) f.fillRect(x - 3 + i * 3, y - 2, 1, 1);
    } else if (glyph === 'check') {
      f.fillStyle = '#2E8A5E';
      f.fillRect(x - 3, y - 2, 1, 1);
      f.fillRect(x - 2, y - 1, 1, 1);
      f.fillRect(x - 1, y - 2, 1, 1);
      f.fillRect(x, y - 3, 1, 1);
      f.fillRect(x + 1, y - 4, 1, 1);
    } else {
      f.fillStyle = '#B8434E';
      f.fillRect(x, y - 5, 1, 3);
      f.fillRect(x, y - 1, 1, 1);
    }
  }

  private lastOverlayKey = '';

  private emitOverlay() {
    if (!this.opts.onOverlay) return;
    // only touch the DOM when something moved (camera, zoom, size or agents)
    const key = `${this.camX.toFixed(2)}|${this.camY.toFixed(2)}|${this.zoom}|${this.canvas.width}|${this.agents.map((a) => `${a.id}:${a.x.toFixed(1)}:${a.y.toFixed(1)}:${a.carrying}`).join(',')}`;
    if (key === this.lastOverlayKey) return;
    this.lastOverlayKey = key;
    const items: OverlayItem[] = [];
    const rect = this.canvas.getBoundingClientRect();
    for (const b of BUILDINGS) {
      const p = this.worldToCss(b.x + b.w / 2, BASE - b.h);
      items.push({ key: `b:${b.district}`, x: p.x, y: p.y, visible: p.x > -40 && p.x < rect.width + 40 });
    }
    for (const a of this.agents) {
      const p = this.worldToCss(a.x, a.y - (a.carrying ? 30 : 24));
      items.push({ key: `a:${a.id}`, x: p.x, y: p.y, visible: a.phase !== 'done' && p.x > -40 && p.x < rect.width + 40 });
    }
    this.opts.onOverlay(items);
  }

  // ------------------------------------------------------------------------- input
  private bindInput() {
    const c = this.canvas;
    let down: { x: number; y: number; cam: number; moved: boolean; id: number } | null = null;
    c.addEventListener('pointerdown', (e) => {
      down = { x: e.clientX, y: e.clientY, cam: this.camX, moved: false, id: e.pointerId };
      c.setPointerCapture(e.pointerId);
    });
    c.addEventListener('pointermove', (e) => {
      if (!down || down.id !== e.pointerId) return;
      const dx = e.clientX - down.x;
      if (Math.abs(dx) > 4) down.moved = true;
      if (down.moved) {
        const dpr = c.width / Math.max(1, c.getBoundingClientRect().width);
        this.followId = null;
        this.targetCamX = null;
        this.camX = down.cam - (dx * dpr) / this.zoom;
        this.clampCam();
        this.dirty = true;
        this.kick();
      }
    });
    const up = (e: PointerEvent) => {
      if (!down || down.id !== e.pointerId) return;
      const wasClick = !down.moved;
      down = null;
      if (wasClick) {
        const rect = c.getBoundingClientRect();
        this.click(e.clientX - rect.left, e.clientY - rect.top);
      }
    };
    c.addEventListener('pointerup', up);
    c.addEventListener('pointercancel', () => {
      down = null;
    });
    c.addEventListener(
      'wheel',
      (e) => {
        if (Math.abs(e.deltaX) > Math.abs(e.deltaY) && !e.ctrlKey) {
          e.preventDefault();
          const dpr = c.width / Math.max(1, c.getBoundingClientRect().width);
          this.pan((e.deltaX * dpr) / this.zoom);
          return;
        }
        if (!e.ctrlKey && !e.metaKey && Math.abs(e.deltaY) < 30) return;
        e.preventDefault();
        const rect = c.getBoundingClientRect();
        this.zoomBy(e.deltaY < 0 ? 1 : -1, { x: e.clientX - rect.left, y: e.clientY - rect.top });
      },
      { passive: false },
    );
  }

  private click(cssX: number, cssY: number) {
    const dpr = this.canvas.width / Math.max(1, this.canvas.getBoundingClientRect().width);
    const wx = this.camX + (cssX * dpr) / this.zoom;
    const wy = this.camY + (cssY * dpr) / this.zoom;
    const hitAgent = [...this.agents].reverse().find((a) => Math.abs(wx - a.x) <= 7 && wy <= a.y + 2 && wy >= a.y - 22);
    if (hitAgent) return this.select({ kind: 'agent', id: hitAgent.id });
    const hitB = BUILDINGS.find((b) => wx >= b.x && wx <= b.x + b.w && wy >= BASE - b.h && wy <= BASE + 4);
    this.select(hitB ? { kind: 'building', district: hitB.district } : null);
  }

  select(s: Selection) {
    this.selected = s;
    this.dirty = true;
    this.kick();
    this.opts.onSelect?.(s);
  }

  destroy() {
    this.destroyed = true;
    if (this.raf) cancelAnimationFrame(this.raf);
    if (this.timer) clearTimeout(this.timer);
    document.removeEventListener('visibilitychange', this.onVisibility);
  }
}
