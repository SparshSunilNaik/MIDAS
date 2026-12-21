import { useEffect, useRef, useState } from 'react';
import { DISTRICT_LABEL, type District } from '../../../src/core/city.ts';
import { setPrefs, useStore } from '../lib/store.ts';
import { attachEngine } from './bus.ts';
import { type Agent, CityEngine, type OverlayItem, type Selection } from './engine.ts';
import { BUILDINGS, type CityState } from './world.ts';

interface Props {
  state: CityState;
  onSelect: (s: Selection) => void;
  selected: Selection;
  describe: (d: District) => string;
}

/** Canvas city + crisp DOM overlay (labels, amount tags) + accessible controls. */
export function CityView({ state, onSelect, selected, describe }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<CityEngine | null>(null);
  const overlayRefs = useRef(new Map<string, HTMLElement>());
  const prefs = useStore((s) => s.prefs);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [failed, setFailed] = useState(false);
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
    if (e && e.selected !== selected) {
      e.selected = selected;
      e.kick();
    }
  }, [selected]);

  const setRef = (key: string) => (el: HTMLElement | null) => {
    if (el) overlayRefs.current.set(key, el);
    else overlayRefs.current.delete(key);
  };

  const following = engineRef.current?.following ?? null;

  return (
    <>
      <canvas ref={canvasRef} aria-hidden="true" data-testid="city-canvas" />
      {failed && (
        <div className="hud hud-tl panel glass" role="alert">
          The city could not start in this browser (Canvas unavailable). Every finance feature still works from the Ledger.
        </div>
      )}
      <div className="city-vignette" />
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
            aria-label={`${a.label}${a.amountText ? `, ${a.amountText}` : ''}. ${a.phase === 'waiting' ? 'Waiting for the ledger to confirm.' : a.phase === 'failing' ? `Failed: ${a.failMessage ?? ''}` : ''}`}
            data-testid="agent-tag"
            data-phase={a.phase}
          >
            {a.amountText && <span className="amt">{a.phase === 'failing' ? 'Not recorded' : a.amountText}</span>}
            <span className="lbl">{a.phase === 'waiting' ? 'Awaiting ledger…' : a.phase === 'failing' ? 'Failed' : a.label}</span>
          </button>
        ))}
      </div>
      <div className="hud hud-bl">
        <div className="city-controls panel glass" role="toolbar" aria-label="City view controls">
          <button type="button" className="btn sm icon ghost" aria-label="Zoom out" onClick={() => engineRef.current?.zoomBy(-1)}>
            −
          </button>
          <button type="button" className="btn sm icon ghost" aria-label="Zoom in" onClick={() => engineRef.current?.zoomBy(1)}>
            +
          </button>
          <button type="button" className="btn sm ghost" onClick={() => engineRef.current?.resetView()}>
            Reset view
          </button>
          <span style={{ width: 1, height: 18, background: 'var(--line-2)' }} />
          <button type="button" className="btn sm ghost" aria-pressed={prefs.paused} onClick={() => setPrefs({ paused: !prefs.paused })}>
            {prefs.paused ? '▶ Resume' : '❚❚ Pause'}
          </button>
          <div className="seg" role="group" aria-label="Animation speed">
            {[0.5, 1, 2, 4].map((s) => (
              <button key={s} type="button" aria-pressed={prefs.speed === s} onClick={() => setPrefs({ speed: s })} style={{ height: 22, padding: '0 7px', fontSize: 11.5 }}>
                {s}×
              </button>
            ))}
          </div>
          {following ? (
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
  const e = (window as unknown as { __midasCity?: CityEngine }).__midasCity;
  e?.follow(id);
}
