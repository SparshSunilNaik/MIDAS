import { useEffect, useRef, useState } from 'react';
import { DISTRICT_LABEL, type District } from '../../../src/core/city.ts';
import { setObserve, setPrefs, useStore } from '../lib/store.ts';
import { attachEngine } from './bus.ts';
import { type Agent, CityEngine, type OverlayItem, type Selection, type Weather } from './engine.ts';
import { PERSONA } from './personas.ts';
import { BUILDINGS, type CityState, type LightingMode } from './world.ts';

export interface CityPrefs {
  lighting: LightingMode;
  weather: Weather;
  ambient: boolean;
  citizens: boolean;
}

interface Props {
  state: CityState;
  onSelect: (s: Selection) => void;
  selected: Selection;
  describe: (d: District) => string;
  prefs: CityPrefs;
  onPrefs: (p: Partial<CityPrefs>) => void;
}

const LIGHTING_LABEL: Record<LightingMode, string> = { night: 'Night (classic)', day: 'Day', auto: 'Local time', cycle: 'Cinematic cycle' };

export function getCity(): CityEngine | undefined {
  return (window as unknown as { __midasCity?: CityEngine }).__midasCity;
}

/** Canvas city + crisp DOM overlay (labels, amount tags) + accessible controls. */
export function CityView({ state, onSelect, selected, describe, prefs: cityPrefs, onPrefs }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<CityEngine | null>(null);
  const overlayRefs = useRef(new Map<string, HTMLElement>());
  const prefs = useStore((s) => s.prefs);
  const observe = useStore((s) => s.observe);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [failed, setFailed] = useState(false);
  const [menu, setMenu] = useState(false);
  const selectRef = useRef(onSelect);
  selectRef.current = onSelect;

  useEffect(() => {
    const canvas = canvasRef.current!;
    let engine: CityEngine;
    try {
      engine = new CityEngine(canvas, {
        onSelect: (s) => selectRef.current(s),
        onAgentsChanged: (a) => setAgents(a.map((x) => ({ ...x }))),
        onOverlay: (items: OverlayItem[]) => {
          for (const it of items) {
            const el = overlayRefs.current.get(it.key);
            if (!el) continue;
            el.style.transform = it.visible ? `translate(${Math.round(it.x)}px, ${Math.round(it.y)}px) translate(-50%, -100%)` : 'translate(-9999px,-9999px)';
          }
        },
      });
    } catch {
      setFailed(true);
      return;
    }
    engineRef.current = engine;
    attachEngine(engine);
    const ro = new ResizeObserver(() => engine.resize());
    ro.observe(canvas);
    engine.resetView();
    (window as unknown as { __midasCity?: CityEngine }).__midasCity = engine;
    return () => {
      ro.disconnect();
      attachEngine(null);
      engine.destroy();
      engineRef.current = null;
    };
  }, []);

  useEffect(() => {
    engineRef.current?.setState(state);
  }, [state]);

  useEffect(() => {
    const e = engineRef.current;
    if (!e) return;
    e.setReducedMotion(prefs.reducedMotion);
    e.setPaused(prefs.paused);
    e.setSpeed(prefs.speed);
  }, [prefs.reducedMotion, prefs.paused, prefs.speed]);

  useEffect(() => {
    const e = engineRef.current;
    if (!e) return;
    e.setLighting(cityPrefs.lighting);
    e.setWeather(cityPrefs.weather);
    e.setAmbient(cityPrefs.ambient);
    e.setCitizens(cityPrefs.citizens);
  }, [cityPrefs.lighting, cityPrefs.weather, cityPrefs.ambient, cityPrefs.citizens]);

  useEffect(() => {
    const e = engineRef.current;
    if (e && e.selected !== selected) {
      e.selected = selected;
      e.kick();
    }
  }, [selected]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: re-run when observation mode toggles
  useEffect(() => {
    // the canvas resizes when observation mode toggles; re-frame the camera
    const id = requestAnimationFrame(() => engineRef.current?.resize());
    return () => cancelAnimationFrame(id);
  }, [observe]);

  const setRef = (key: string) => (el: HTMLElement | null) => {
    if (el) overlayRefs.current.set(key, el);
    else overlayRefs.current.delete(key);
  };

  const following = engineRef.current?.following ?? null;
  const day = cityPrefs.lighting === 'day';

  function goTo(d: District) {
    const e = engineRef.current;
    if (!e) return;
    e.focusDistrict(d);
    e.select({ kind: 'building', district: d });
  }

  function followNewest() {
    const e = engineRef.current;
    const newest = [...agents].sort((a, b) => b.createdAt - a.createdAt)[0];
    if (e && newest) e.follow(newest.id);
  }

  function toggleFullscreen() {
    const p = document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.();
    p?.catch(() => {});
  }

  return (
    <>
      <canvas ref={canvasRef} aria-hidden="true" data-testid="city-canvas" />
      {failed && (
        <div className="hud hud-tl panel glass" role="alert">
          The city could not start in this browser (Canvas unavailable). Every finance feature still works from the Ledger.
        </div>
      )}
      <div className={`city-vignette ${day ? 'day' : ''}`} />
      <div className="city-overlay" role="group" aria-label="City buildings and couriers">
        {BUILDINGS.map((b) => (
          <button
            key={b.district}
            ref={setRef(`b:${b.district}`)}
            type="button"
            className="bldg-label"
            aria-pressed={selected?.kind === 'building' && selected.district === b.district}
            aria-label={`${DISTRICT_LABEL[b.district]}. ${describe(b.district)}`}
            onClick={() => {
              engineRef.current?.select({ kind: 'building', district: b.district });
            }}
          >
            {DISTRICT_LABEL[b.district]}
          </button>
        ))}
        {agents.map((a) => (
          <button
            key={a.id}
            ref={setRef(`a:${a.id}`)}
            type="button"
            className={`agent-tag ${a.phase === 'waiting' ? 'pending' : ''} ${a.replay ? 'replay' : ''} ${a.phase === 'failing' ? 'failed' : ''}`}
            onClick={() => engineRef.current?.select({ kind: 'agent', id: a.id })}
            aria-label={`${PERSONA[a.kind].name}, ${PERSONA[a.kind].role}: ${a.label}${a.amountText && !prefs.privacy ? `, ${a.amountText}` : ''}. ${a.phase === 'waiting' ? 'Waiting for the ledger to confirm.' : a.phase === 'failing' ? `Failed: ${a.failMessage ?? ''}` : ''}`}
            data-testid="agent-tag"
            data-phase={a.phase}
          >
            {a.amountText && <span className="amt">{a.phase === 'failing' ? 'Not recorded' : prefs.privacy ? '•••••' : a.amountText}</span>}
            <span className="lbl">{a.phase === 'waiting' ? 'Awaiting ledger…' : a.phase === 'failing' ? 'Failed' : a.label}</span>
          </button>
        ))}
      </div>
      <div className={`hud ${observe ? 'hud-observe' : 'hud-bl'}`}>
        <div className="city-controls panel glass" role="toolbar" aria-label="City view controls">
          <button type="button" className="btn sm icon ghost" aria-label="Zoom out" onClick={() => engineRef.current?.zoomBy(-1)}>
            −
          </button>
          <button type="button" className="btn sm icon ghost" aria-label="Zoom in" onClick={() => engineRef.current?.zoomBy(1)}>
            +
          </button>
          <button type="button" className="btn sm ghost" onClick={() => engineRef.current?.resetView()}>
            Reset
          </button>
          <span className="ctl-sep" />
          <button type="button" className="btn sm ghost" aria-pressed={prefs.paused} onClick={() => setPrefs({ paused: !prefs.paused })}>
            {prefs.paused ? '▶ Resume' : '❚❚ Pause'}
          </button>
          <div className="seg" role="group" aria-label="Animation speed">
            {[0.5, 1, 2, 4].map((s) => (
              <button key={s} type="button" aria-pressed={prefs.speed === s} onClick={() => setPrefs({ speed: s })} className="seg-xs">
                {s}×
              </button>
            ))}
          </div>
          <span className="ctl-sep" />
          <label className="sr-only" htmlFor="goto-building">
            Go to building
          </label>
          <select
            id="goto-building"
            className="input ctl-select"
            value=""
            onChange={(e) => {
              if (e.target.value) goTo(e.target.value as District);
            }}
            data-testid="goto-building"
          >
            <option value="">Go to…</option>
            {BUILDINGS.map((b) => (
              <option key={b.district} value={b.district}>
                {DISTRICT_LABEL[b.district]}
              </option>
            ))}
          </select>
          <div className="ctl-menu">
            <button type="button" className="btn sm ghost" aria-expanded={menu} aria-haspopup="true" onClick={() => setMenu(!menu)} data-testid="atmosphere-btn">
              ☾ Atmosphere
            </button>
            {menu && (
              <div className="ctl-popover panel glass" role="group" aria-label="Atmosphere">
                <label className="field">
                  <span>Lighting</span>
                  <select className="input" value={cityPrefs.lighting} onChange={(e) => onPrefs({ lighting: e.target.value as LightingMode })} data-testid="lighting-select">
                    {(Object.keys(LIGHTING_LABEL) as LightingMode[]).map((m) => (
                      <option key={m} value={m}>
                        {LIGHTING_LABEL[m]}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="check">
                  <input type="checkbox" checked={cityPrefs.weather === 'rain'} onChange={(e) => onPrefs({ weather: e.target.checked ? 'rain' : 'clear' })} /> Rain
                </label>
                <label className="check">
                  <input type="checkbox" checked={cityPrefs.citizens} onChange={(e) => onPrefs({ citizens: e.target.checked })} /> Ambient residents
                </label>
                <label className="check">
                  <input type="checkbox" checked={cityPrefs.ambient} onChange={(e) => onPrefs({ ambient: e.target.checked })} /> Sky traffic, twinkles &amp; shooting stars
                </label>
                <label className="check">
                  <input type="checkbox" checked={prefs.reducedMotion} onChange={(e) => setPrefs({ reducedMotion: e.target.checked })} /> Reduced motion
                </label>
                <p className="hint" style={{ margin: 0 }}>
                  Weather, light and residents are scenery only — they never represent financial events. Saved per space.
                </p>
              </div>
            )}
          </div>
          <span className="ctl-sep" />
          <button type="button" className="btn sm ghost" aria-pressed={prefs.privacy} onClick={() => setPrefs({ privacy: !prefs.privacy })} title="Hide amounts and account names (P)" data-testid="privacy-toggle">
            {prefs.privacy ? '◉ Private' : '◎ Privacy'}
          </button>
          {observe ? (
            <>
              <button type="button" className="btn sm ghost" onClick={followNewest} disabled={agents.length === 0}>
                Follow courier
              </button>
              {following && (
                <button type="button" className="btn sm ghost" onClick={() => engineRef.current?.follow(null)}>
                  Unfollow
                </button>
              )}
              <button type="button" className="btn sm ghost" onClick={toggleFullscreen}>
                ⛶ Fullscreen
              </button>
              <button type="button" className="btn sm" onClick={() => setObserve(false)} data-testid="observe-exit">
                Exit · Esc
              </button>
            </>
          ) : (
            <button type="button" className="btn sm ghost" onClick={() => setObserve(true)} title="Observation mode (O)" data-testid="observe-btn">
              ◱ Observe
            </button>
          )}
          {following && !observe ? (
            <button type="button" className="btn sm ghost" onClick={() => engineRef.current?.follow(null)}>
              Stop following
            </button>
          ) : null}
          <span className="sr-only" aria-live="polite">
            {agents.filter((a) => a.phase === 'waiting').length ? 'A courier is waiting for the ledger to confirm.' : ''}
          </span>
        </div>
      </div>
    </>
  );
}

export function followAgent(id: string) {
  getCity()?.follow(id);
}
