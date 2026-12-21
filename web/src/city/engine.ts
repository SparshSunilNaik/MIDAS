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
import { AGENT_ACCENT, buildAgentAtlas, type CitizenKind, P, PARCEL, PARCEL_SHAPE, type Pose } from './sprites.ts';
import {
  BASE,
  BUILDINGS,
  type CityState,
  DEFAULT_STATE,
  doorX,
  LANE_Y,
  paintGround,
  paintLamps,
  paintCelestial,
  paintSkyline,
  PROMENADE_Y,
  type LightingMode,
  type SkyLook,
  skyAt,
  gardenPlots,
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

export type Selection =
  | { kind: 'building'; district: District }
  | { kind: 'agent'; id: string }
  | { kind: 'goal'; index: number }
  | { kind: 'citizen'; id: string }
  | null;

export type Weather = 'clear' | 'rain';

export interface Citizen {
  id: string;
  kind: CitizenKind;
  x: number;
  y: number;
  tx: number;
  ty: number;
  idle: number; // ms remaining idle
  facingLeft: boolean;
  phaseT: number;
}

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
  private layers!: { stars: HTMLCanvasElement; planet: HTMLCanvasElement; far: HTMLCanvasElement; mid: HTMLCanvasElement; ground: HTMLCanvasElement; buildings: HTMLCanvasElement; reflect: HTMLCanvasElement };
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
  lighting: LightingMode = 'night';
  weather: Weather = 'clear';
  ambient = true;
  citizensOn = true;
  citizens: Citizen[] = [];
  private drops: { x: number; y: number; v: number }[] = [];
  private shooting: { x: number; y: number; t: number } | null = null;
  private nextShooting = 9000;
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
    this.spawnCitizens();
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
    const stars = this.mk(WORLD_W, WORLD_H);
    paintCelestial(stars.getContext('2d')!, 'stars');
    const planet = this.mk(WORLD_W, WORLD_H);
    paintCelestial(planet.getContext('2d')!, 'planet');
    const far = this.mk(WORLD_W + 420, WORLD_H);
    paintSkyline(far.getContext('2d')!, far.width, 3, '#0C1226', '#151D38', 'rgba(232,193,118,0.30)', 0.07, 40, 120);
    const mid = this.mk(WORLD_W + 240, WORLD_H);
    paintSkyline(mid.getContext('2d')!, mid.width, 5, '#10172E', '#1C2646', 'rgba(232,193,118,0.45)', 0.12, 24, 84);
    const ground = this.mk(WORLD_W, WORLD_H);
    paintGround(ground.getContext('2d')!);
    const buildings = this.mk(WORLD_W, WORLD_H);
    const reflect = this.mk(WORLD_W, WORLD_H);
    this.layers = { stars, planet, far, mid, ground, buildings, reflect };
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
    return Math.max(this.minZoom(), Math.min(8, Math.max(byWidth, minForHeight)));
  }

  /** Phones get 1 world px per CSS px so the whole skyline stays legible; desktops start at 2. */
  minZoom() {
    return this.canvas.width < 600 ? 1 : 2;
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
    const next = Math.max(this.minZoom(), Math.min(10, old + dir));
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
    this.updateCitizens(sdt);
    if (this.ambient && !this.reducedMotion) {
      if (this.shooting) {
        this.shooting.t += dt;
        if (this.shooting.t > 700) this.shooting = null;
      } else {
        this.nextShooting -= dt;
        if (this.nextShooting <= 0) {
          this.shooting = { x: 60 + Math.random() * (WORLD_W - 200), y: 12 + Math.random() * 60, t: 0 };
          this.nextShooting = 18_000 + Math.random() * 30_000;
        }
      }
    }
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
          if (a.phaseT > (this.reducedMotion ? 2600 : 1800)) {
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
  /** Fractional hour that drives the lighting model. */
  hour(): number {
    switch (this.lighting) {
      case 'night':
        return 23;
      case 'day':
        return 12.5;
      case 'auto': {
        const d = new Date();
        return d.getHours() + d.getMinutes() / 60;
      }
      case 'cycle':
        // cinematic day in four minutes of animation time, starting at dusk
        return this.reducedMotion ? new Date().getHours() + new Date().getMinutes() / 60 : (18 + (this.t / 240_000) * 24) % 24;
    }
  }

  look(): SkyLook {
    return skyAt(this.hour());
  }

  setLighting(mode: LightingMode) {
    this.lighting = mode;
    this.dirty = true;
    this.kick();
  }

  setWeather(w: Weather) {
    this.weather = w;
    this.drops = [];
    this.dirty = true;
    this.kick();
  }

  setAmbient(on: boolean) {
    this.ambient = on;
    this.dirty = true;
    this.kick();
  }

  setCitizens(on: boolean) {
    this.citizensOn = on;
    if (!on) this.citizens = [];
    else this.spawnCitizens();
    this.dirty = true;
    this.kick();
  }

  private spawnCitizens() {
    if (this.citizens.length) return;
    const kinds: CitizenKind[] = ['citizen1', 'citizen2', 'citizen3', 'citizen1'];
    const starts = [180, 330, 610, 760];
    this.citizens = kinds.map((kind, i) => ({ id: `cit-${i}`, kind, x: starts[i]!, y: PROMENADE_Y, tx: starts[i]!, ty: PROMENADE_Y, idle: 800 + i * 1500, facingLeft: i % 2 === 1, phaseT: 0 }));
  }

  private updateCitizens(dt: number) {
    if (!this.citizensOn || this.reducedMotion) return;
    for (const c of this.citizens) {
      c.phaseT += dt;
      if (c.idle > 0) {
        c.idle -= dt;
        if (c.idle <= 0) {
          // choose a new errand: a building door, the market, or the waterfront railing
          const r = Math.random();
          const doors = BUILDINGS.map((b) => b.x + b.door);
          if (c.kind === 'citizen2' && r < 0.6) c.tx = doorX('expenses') + (Math.random() * 40 - 20);
          else c.tx = Math.max(20, Math.min(WORLD_W - 20, doors[Math.floor(Math.random() * doors.length)]! + (Math.random() * 30 - 15)));
          c.ty = c.kind === 'citizen3' || r > 0.82 ? WATER_Y - 4 : PROMENADE_Y;
        }
        continue;
      }
      const step = (14 * dt) / 1000;
      const dx = c.tx - c.x;
      const dy = c.ty - c.y;
      if (Math.abs(dx) <= step && Math.abs(dy) <= step) {
        c.x = c.tx;
        c.y = c.ty;
        c.idle = 2500 + Math.random() * 6000;
        continue;
      }
      // walk horizontally on the promenade first, then step down/up
      if (Math.abs(dy) > step && Math.abs(dx) <= step) c.y += Math.sign(dy) * step * 0.8;
      else {
        c.x += Math.sign(dx) * Math.min(step, Math.abs(dx));
        c.facingLeft = dx < 0;
      }
    }
  }

  private render() {
    const f = this.fctx;
    const t = this.t;
    const L = this.layers;
    const look = this.look();
    const anim = !this.reducedMotion;
    f.imageSmoothingEnabled = false;
    f.globalCompositeOperation = 'source-over';
    f.clearRect(0, 0, WORLD_W, WORLD_H);
    // ---- scene (everything that receives the lighting grade)
    f.drawImage(L.far, Math.round(this.camX * 0.65) - 200, 0);
    if (this.ambient) this.drawTraffic(f, t, look);
    f.drawImage(L.mid, Math.round(this.camX * 0.35) - 120, 0);
    f.drawImage(L.ground, 0, 0);
    f.drawImage(L.buildings, 0, 0);
    f.globalAlpha = 0.25 + look.lights * 0.75;
    for (const b of BUILDINGS) b.glow?.call(b, f, t, this.state, b.x, BASE - b.h);
    f.globalAlpha = Math.max(0.15, look.lights);
    paintLamps(f, t);
    f.globalAlpha = 1;
    const [tr, tg, tb, ta] = look.tint;
    const rainy = this.weather === 'rain';
    if (ta > 0 || rainy) {
      f.globalCompositeOperation = 'source-atop';
      if (ta > 0) {
        f.fillStyle = `rgba(${tr | 0},${tg | 0},${tb | 0},${ta})`;
        f.fillRect(0, 0, WORLD_W, WATER_Y);
      }
      if (rainy) {
        f.fillStyle = 'rgba(12,18,34,0.22)';
        f.fillRect(0, 0, WORLD_W, WATER_Y);
      }
      f.globalCompositeOperation = 'source-over';
    }
    // ---- sky behind the scene
    f.globalCompositeOperation = 'destination-over';
    if (this.shooting && look.stars > 0.4) {
      const k = this.shooting.t / 700;
      const sx = this.shooting.x + k * 90;
      const sy = this.shooting.y + k * 30;
      for (let i = 0; i < 14; i++) {
        f.fillStyle = `rgba(255,244,214,${(1 - i / 14) * (1 - k) * 0.9})`;
        f.fillRect(Math.round(sx - i * 3), Math.round(sy - i), 2, 1);
      }
    }
    if (look.stars > 0.01 && anim && this.ambient) {
      const rand = rng(Math.floor(t / 600));
      f.globalAlpha = look.stars * (rainy ? 0.25 : 1);
      f.fillStyle = '#FFF4D6';
      for (let i = 0; i < 8; i++) f.fillRect(Math.floor(rand() * WORLD_W), Math.floor(rand() * 140), 1, 1);
      f.globalAlpha = 1;
    }
    f.drawImage(this.skyLayer(look, rainy), 0, 0);
    f.globalCompositeOperation = 'source-over';
    // ---- characters stay vivid (drawn after the grade)
    this.drawSelection(f, t);
    this.drawResidents(f, t);
    if (this.citizensOn) for (const c of [...this.citizens].sort((a, b) => a.y - b.y)) this.drawCitizen(f, c, t);
    const sorted = [...this.agents].sort((a, b) => a.y - b.y);
    for (const a of sorted) this.drawAgent(f, a, t);
    this.drawWater(f, t, look);
    if (rainy) this.drawRain(f, t);
    // ---- blit to screen
    const c = this.ctx;
    c.imageSmoothingEnabled = false;
    c.fillStyle = look.top;
    c.fillRect(0, 0, this.canvas.width, this.canvas.height);
    c.drawImage(this.frame, this.camX, this.camY, this.viewW, this.viewH, 0, 0, this.canvas.width, this.canvas.height);
    this.emitOverlay();
  }

  private skyCanvas: HTMLCanvasElement | null = null;
  private skyKey = '';

  /** Gradient + stars + planet composed once per lighting state (not every frame). */
  private skyLayer(look: SkyLook, rainy: boolean): HTMLCanvasElement {
    const key = `${look.top}${look.mid}${look.low}${look.horizon}${look.stars.toFixed(2)}${look.planet.toFixed(2)}${rainy}`;
    if (this.skyCanvas && key === this.skyKey) return this.skyCanvas;
    const c = this.skyCanvas ?? this.mk(WORLD_W, WORLD_H);
    const g2 = c.getContext('2d')!;
    const g = g2.createLinearGradient(0, 0, 0, BASE);
    g.addColorStop(0, look.top);
    g.addColorStop(0.55, look.mid);
    g.addColorStop(0.85, look.low);
    g.addColorStop(1, look.horizon);
    g2.globalAlpha = 1;
    g2.fillStyle = g;
    g2.fillRect(0, 0, WORLD_W, WORLD_H);
    if (look.stars > 0.01) {
      g2.globalAlpha = look.stars * (rainy ? 0.25 : 1);
      g2.drawImage(this.layers.stars, 0, 0);
    }
    if (look.planet > 0.01) {
      g2.globalAlpha = look.planet;
      g2.drawImage(this.layers.planet, 0, 0);
    }
    g2.globalAlpha = 1;
    this.skyCanvas = c;
    this.skyKey = key;
    return c;
  }

  private drawCitizen(f: CanvasRenderingContext2D, c: Citizen, t: number) {
    const moving = c.idle <= 0 && !this.reducedMotion;
    const pose: Pose = moving ? (['walk1', 'stand', 'walk3', 'walk2'] as const)[Math.floor(c.phaseT / 160) % 4]! : 'stand';
    const [sx, sy] = this.atlas.frame(c.kind, pose, c.facingLeft);
    const x = Math.round(c.x);
    const y = Math.round(c.y);
    const sel = this.selected?.kind === 'citizen' && this.selected.id === c.id;
    f.fillStyle = sel ? P.mist : 'rgba(0,0,0,0.4)';
    f.fillRect(x - 3, y, 7, 1);
    f.globalAlpha = 0.92;
    f.drawImage(this.atlas.canvas, sx, sy, 12, 14, x - 6, y - 14, 12, 14);
    f.globalAlpha = 1;
    // an idle resident at the waterfront occasionally looks up at the sky
    if (!moving && c.y > PROMENADE_Y + 4 && Math.floor(t / 2000 + c.x) % 5 === 0) {
      f.fillStyle = 'rgba(242,240,234,0.5)';
      f.fillRect(x, y - 17, 1, 1);
    }
  }

  private drawRain(f: CanvasRenderingContext2D, t: number) {
    const still = this.reducedMotion || this.paused;
    if (this.drops.length === 0) {
      const rand = rng(99);
      this.drops = Array.from({ length: 150 }, () => ({ x: rand() * WORLD_W, y: rand() * WORLD_H, v: 120 + rand() * 80 }));
    }
    f.fillStyle = 'rgba(170,195,230,0.38)';
    for (const d of this.drops) {
      const y = still ? d.y : (d.y + (t / 1000) * d.v) % WORLD_H;
      const x = still ? d.x : (d.x - (t / 1000) * d.v * 0.18 + WORLD_W * 4) % WORLD_W;
      f.fillRect(Math.round(x), Math.round(y), 1, 3);
      f.fillRect(Math.round(x) - 1, Math.round(y) + 3, 1, 2);
    }
    if (!still) {
      const rand = rng(Math.floor(t / 200));
      f.fillStyle = 'rgba(170,195,230,0.45)';
      for (let i = 0; i < 18; i++) f.fillRect(Math.floor(rand() * WORLD_W), WATER_Y + 2 + Math.floor(rand() * 56), 3, 1);
    }
  }

  private drawTraffic(f: CanvasRenderingContext2D, t: number, look: SkyLook) {
    const lanes = [96, 112, 131, 150];
    for (let i = 0; i < 9; i++) {
      const lane = lanes[i % lanes.length]!;
      const dir = i % 2 ? -1 : 1;
      const speed = 0.012 + (i % 3) * 0.006;
      const span = WORLD_W + 160;
      let x = ((t * speed * dir + i * 173) % span + span) % span - 80;
      x = Math.round(x + this.camX * 0.5);
      const col = i % 3 === 0 ? P.coral : i % 3 === 1 ? P.cyan : P.goldHi;
      f.globalAlpha = 0.1 + 0.25 * look.lights;
      f.fillStyle = col;
      f.fillRect(dir > 0 ? x - 6 : x + 3, lane, 6, 1);
      f.globalAlpha = 1;
      f.fillStyle = '#1C2646';
      f.fillRect(x, lane - 1, 3, 2);
      f.fillStyle = col;
      f.fillRect(dir > 0 ? x + 2 : x, lane, 1, 1);
    }
  }

  private drawWater(f: CanvasRenderingContext2D, t: number, look: SkyLook) {
    f.fillStyle = look.water;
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
    const [tr, tg, tb, ta] = look.tint;
    if (ta > 0) {
      // the water mirrors the sky's colour by day
      f.fillStyle = `rgba(${tr | 0},${tg | 0},${tb | 0},${ta * 0.7})`;
      f.fillRect(0, WATER_Y, WORLD_W, WORLD_H - WATER_Y);
    }
    // specular glints
    if (!still && this.ambient) {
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
    if (a.phase === 'delivering' && !this.reducedMotion) pose = a.phaseT < 900 && Math.floor(a.phaseT / 160) % 2 ? 'jump' : 'stand';
    if (a.phase === 'waiting' && !this.reducedMotion) pose = Math.floor(t / 450) % 2 ? 'walk2' : 'stand'; // tapping a foot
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
    // parcel — each courier type carries its own kind of cargo
    if (a.carrying) {
      const py = y - 19 + (pose === 'walk1' || pose === 'walk3' ? 1 : 0);
      const pulse = a.phase === 'waiting' && !this.reducedMotion ? (Math.floor(t / 400) % 2 ? 0.25 : 0.12) : 0.18;
      this.drawParcel(f, a, x, py, alpha, pulse);
    }
    if (a.phase === 'failing') {
      // the parcel is set down, undelivered, while the agent explains
      this.drawParcel(f, { ...a, carrying: true }, x + (a.facingLeft ? -9 : 9), y - 5, alpha, 0);
    }
    // bubbles
    const by = y - (a.carrying ? 27 : 21);
    if (a.phase === 'waiting') this.bubble(f, x, by, P.mist, 'dots', t);
    else if (a.phase === 'delivering') {
      const kind = a.journey.celebrate ?? 'sparkle';
      if (kind === 'alert') this.bubble(f, x, by, P.amber, 'bang', t);
      else this.bubble(f, x, by, P.mint, 'check', t);
      if (!this.reducedMotion) this.celebrate(f, a, x, y, kind, alpha);
    } else if (a.phase === 'failing') this.bubble(f, x, by, P.coral, 'bang', t);
    f.globalAlpha = 1;
  }

  private drawParcel(f: CanvasRenderingContext2D, a: Agent, x: number, py: number, alpha: number, pulse: number) {
    const [c1, c2] = PARCEL[a.journey.parcel] ?? PARCEL.gold!;
    if (pulse > 0) {
      f.globalAlpha = alpha * pulse;
      f.fillStyle = c1;
      f.fillRect(x - 4, py - 2, 9, 7);
    }
    f.globalAlpha = alpha;
    switch (PARCEL_SHAPE[a.kind]) {
      case 'scroll':
        f.fillStyle = P.ink;
        f.fillRect(x - 4, py, 9, 4);
        f.fillStyle = '#E9E2CF';
        f.fillRect(x - 3, py + 1, 7, 2);
        f.fillStyle = c1;
        f.fillRect(x - 4, py, 1, 4);
        f.fillRect(x + 4, py, 1, 4);
        break;
      case 'pouch':
        f.fillStyle = P.ink;
        f.fillRect(x - 3, py - 1, 7, 6);
        f.fillStyle = c1;
        f.fillRect(x - 2, py + 1, 5, 3);
        f.fillStyle = '#6B4E2E';
        f.fillRect(x - 1, py, 3, 1);
        f.fillStyle = c2;
        f.fillRect(x, py - 1, 1, 1);
        break;
      case 'orb':
        f.fillStyle = P.ink;
        f.fillRect(x - 2, py - 1, 5, 6);
        f.fillRect(x - 3, py, 7, 4);
        f.fillStyle = c1;
        f.fillRect(x - 2, py, 5, 4);
        f.fillStyle = c2;
        f.fillRect(x - 1, py, 1, 1);
        break;
      case 'clipboard':
        f.fillStyle = P.ink;
        f.fillRect(x - 3, py - 1, 7, 7);
        f.fillStyle = '#8A6A44';
        f.fillRect(x - 2, py, 5, 5);
        f.fillStyle = '#F2F0EA';
        f.fillRect(x - 1, py + 1, 3, 3);
        f.fillStyle = c1;
        f.fillRect(x - 1, py - 1, 3, 1);
        break;
      case 'folio':
        f.fillStyle = P.ink;
        f.fillRect(x - 3, py - 1, 7, 7);
        f.fillStyle = '#F2F0EA';
        f.fillRect(x - 2, py, 5, 5);
        f.fillStyle = '#8793A8';
        f.fillRect(x - 1, py + 1, 3, 1);
        f.fillRect(x - 1, py + 3, 2, 1);
        break;
      default:
        f.fillStyle = P.ink;
        f.fillRect(x - 3, py - 1, 7, 5);
        f.fillStyle = c1;
        f.fillRect(x - 2, py, 5, 3);
        f.fillStyle = c2;
        f.fillRect(x, py, 1, 3);
        f.fillRect(x - 2, py + 1, 5, 1);
    }
  }

  /** Arrival effects. The kind comes from the persisted event type (see journeyForEvent). */
  private celebrate(f: CanvasRenderingContext2D, a: Agent, x: number, y: number, kind: string, alpha: number) {
    const k = Math.min(1, a.phaseT / 1800);
    const fade = alpha * Math.max(0, 1 - k);
    const acc = AGENT_ACCENT[a.kind];
    f.globalAlpha = fade;
    switch (kind) {
      case 'bloom':
        for (let i = 0; i < 10; i++) {
          f.fillStyle = [P.coral, P.violet, P.goldHi, P.mint][i % 4]!;
          f.fillRect(Math.round(x - 10 + i * 2.2), Math.round(y - 4 - k * (10 + (i % 3) * 6)), 1, 1);
        }
        break;
      case 'flag': {
        const h = Math.round(Math.min(1, k * 2) * 12);
        f.globalAlpha = alpha;
        f.fillStyle = '#C9CFDC';
        f.fillRect(x + 8, y - h, 1, h);
        f.fillStyle = P.gold;
        f.fillRect(x + 9, y - h, 5, 2);
        f.fillRect(x + 9, y - h + 2, 3, 1);
        f.globalAlpha = fade;
        for (let i = 0; i < 8; i++) {
          const ang = (i / 8) * Math.PI * 2;
          f.fillStyle = i % 2 ? P.gold : P.goldHi;
          f.fillRect(Math.round(x + Math.cos(ang) * (5 + k * 14)), Math.round(y - 10 + Math.sin(ang) * (4 + k * 9)), 1, 1);
        }
        break;
      }
      case 'document':
        f.globalAlpha = alpha;
        f.fillStyle = P.ink;
        f.fillRect(x - 3, y - 26, 7, 8);
        f.fillStyle = '#F2F0EA';
        f.fillRect(x - 2, y - 25, 5, 6);
        f.fillStyle = '#8793A8';
        f.fillRect(x - 1, y - 24, 3, 1);
        f.fillRect(x - 1, y - 22, 2, 1);
        break;
      case 'orbit':
        for (let i = 0; i < 24; i++) {
          const ang = (i / 24) * Math.PI * 2;
          f.fillStyle = P.violet;
          f.fillRect(Math.round(x + Math.cos(ang) * (4 + k * 16)), Math.round(y - 8 + Math.sin(ang) * (2 + k * 5)), 1, 1);
        }
        break;
      case 'check':
        f.globalAlpha = alpha;
        f.fillStyle = P.ink;
        f.fillRect(x - 5, y - 30, 11, 9);
        f.fillStyle = P.mint;
        f.fillRect(x - 4, y - 29, 9, 7);
        f.fillStyle = '#123A28';
        for (const [dx, dy] of [
          [-2, -26],
          [-1, -25],
          [0, -26],
          [1, -27],
          [2, -28],
        ] as const)
          f.fillRect(x + dx, y + dy, 1, 1);
        break;
      case 'crates':
        f.globalAlpha = alpha;
        for (const [dx, dy] of [
          [7, -4],
          [12, -4],
          [9, -8],
        ] as const) {
          f.fillStyle = P.ink;
          f.fillRect(x + dx, y + dy, 5, 4);
          f.fillStyle = P.amberLo;
          f.fillRect(x + dx + 1, y + dy + 1, 3, 2);
        }
        break;
      case 'vault':
        for (let i = 0; i < 16; i++) {
          const ang = (i / 16) * Math.PI * 2;
          f.fillStyle = i % 2 ? P.blue : P.cyan;
          f.fillRect(Math.round(x + Math.cos(ang) * (4 + k * 12)), Math.round(y - 9 + Math.sin(ang) * (4 + k * 8)), 1, 1);
        }
        f.globalAlpha = alpha;
        f.fillStyle = P.blue;
        f.fillRect(x - 2, y - 27, 5, 4);
        f.fillStyle = P.ink;
        f.fillRect(x - 1, y - 29, 3, 2);
        f.fillRect(x, y - 26, 1, 2);
        break;
      case 'alert':
      case 'none':
        break;
      default:
        for (let i = 0; i < 6; i++) {
          const ang = (i / 6) * Math.PI * 2;
          f.fillStyle = i % 2 ? acc : P.goldHi;
          f.fillRect(Math.round(x + Math.cos(ang) * (4 + k * 10)), Math.round(y - 8 + Math.sin(ang) * (3 + k * 7)), 1, 1);
        }
    }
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
    const hitPlot = gardenPlots().find((p) => wx >= p.x && wx <= p.x + p.w && wy >= p.y && wy <= p.y + p.h && this.state.goals[p.index]);
    if (hitPlot) return this.select({ kind: 'goal', index: hitPlot.index });
    const hitCit = this.citizensOn ? this.citizens.find((c) => Math.abs(wx - c.x) <= 6 && wy <= c.y + 2 && wy >= c.y - 16) : undefined;
    if (hitCit) return this.select({ kind: 'citizen', id: hitCit.id });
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
