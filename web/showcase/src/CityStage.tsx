/** The real MIDAS city renderer, wrapped without the app's server-backed store. */
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { DISTRICT_LABEL } from '../../../src/core/city.ts';
import { type Agent, type AgentHandle, type AgentMeta, CityEngine, type OverlayItem, type Selection } from '../../src/city/engine.ts';
import { BUILDINGS, type CityState } from '../../src/city/world.ts';
import type { Journey } from '../../../src/core/city.ts';

/**
 * Narrow screens: the shared engine renders at CSS resolution with a minimum zoom of 2, which on a
 * 390 px phone shows only ~195 world px. The showcase shows the whole waterfront instead.
 */
class ShowcaseEngine extends CityEngine {
  override defaultZoom(): number {
    return this.canvas.width < 600 ? 1 : super.defaultZoom();
  }
}

export interface CityStageHandle {
  dispatch(journey: Journey, meta: AgentMeta, pending: boolean): AgentHandle;
  reset(): void;
}

interface Props {
  state: CityState;
  reducedMotion: boolean;
  onSelect: (s: Selection) => void;
  describe: (district: string) => string;
}

export const CityStage = forwardRef<CityStageHandle, Props>(function CityStage({ state, reducedMotion, onSelect, describe }, ref) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<CityEngine | null>(null);
  const overlay = useRef(new Map<string, HTMLElement>());
  const [agents, setAgents] = useState<Agent[]>([]);
  const [paused, setPaused] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [failed, setFailed] = useState(false);
  const selectRef = useRef(onSelect);
  selectRef.current = onSelect;

  useEffect(() => {
    let engine: CityEngine;
    try {
      engine = new ShowcaseEngine(canvasRef.current!, {
        onSelect: (s) => selectRef.current(s),
        onAgentsChanged: (a) => setAgents(a.map((x) => ({ ...x }))),
        onOverlay: (items: OverlayItem[]) => {
          for (const it of items) {
            const el = overlay.current.get(it.key);
            if (el) el.style.transform = it.visible ? `translate(${Math.round(it.x)}px, ${Math.round(it.y)}px) translate(-50%, -100%)` : 'translate(-9999px,-9999px)';
          }
        },
      });
    } catch {
      setFailed(true);
      return;
    }
    engineRef.current = engine;
    const ro = new ResizeObserver(() => engine.resize());
    ro.observe(canvasRef.current!);
    engine.resetView();
    return () => {
      ro.disconnect();
      engine.destroy();
      engineRef.current = null;
    };
  }, []);

  useEffect(() => {
    engineRef.current?.setState(state);
  }, [state]);
  useEffect(() => {
    engineRef.current?.setReducedMotion(reducedMotion);
  }, [reducedMotion]);
  useEffect(() => {
    engineRef.current?.setPaused(paused);
  }, [paused]);
  useEffect(() => {
    engineRef.current?.setSpeed(speed);
  }, [speed]);

  useImperativeHandle(ref, () => ({
    dispatch: (journey, meta, pending) => {
      const e = engineRef.current;
      if (!e) return { id: 'none', confirm: () => {}, fail: () => {} };
      return e.dispatch(journey, meta, pending);
    },
    reset: () => engineRef.current?.resetView(),
  }));

  const setEl = (key: string) => (el: HTMLElement | null) => {
    if (el) overlay.current.set(key, el);
    else overlay.current.delete(key);
  };

  return (
    <>
      <canvas ref={canvasRef} aria-hidden="true" data-testid="city-canvas" />
      {failed && (
        <div className="hud hud-tl panel glass" role="alert">
          This browser could not start the city canvas. The rest of the demo still works.
        </div>
      )}
      <div className="city-vignette" />
      <div className="city-overlay" role="group" aria-label="City buildings and couriers">
        {BUILDINGS.map((b) => (
          <button key={b.district} ref={setEl(`b:${b.district}`)} type="button" className="bldg-label" aria-label={`${DISTRICT_LABEL[b.district]}. ${describe(b.district)}`} onClick={() => engineRef.current?.select({ kind: 'building', district: b.district })}>
            {DISTRICT_LABEL[b.district]}
          </button>
        ))}
        {agents.map((a) => (
          <button
            key={a.id}
            ref={setEl(`a:${a.id}`)}
            type="button"
            className={`agent-tag ${a.phase === 'waiting' ? 'pending' : ''} ${a.replay ? 'replay' : ''} ${a.phase === 'failing' ? 'failed' : ''}`}
            onClick={() => engineRef.current?.select({ kind: 'agent', id: a.id })}
            aria-label={`${a.label}${a.amountText ? `, ${a.amountText}` : ''}`}
            data-testid="agent-tag"
            data-phase={a.phase}
          >
            {a.amountText && <span className="amt">{a.phase === 'failing' ? 'Not recorded' : a.amountText}</span>}
            <span className="lbl">{a.phase === 'waiting' ? 'Demo · checking…' : a.phase === 'failing' ? 'Failed' : a.label}</span>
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
          <button type="button" className="btn sm ghost" aria-pressed={paused} onClick={() => setPaused(!paused)}>
            {paused ? '▶ Resume' : '❚❚ Pause'}
          </button>
          <div className="seg" role="group" aria-label="Animation speed">
            {[0.5, 1, 2, 4].map((s) => (
              <button key={s} type="button" aria-pressed={speed === s} onClick={() => setSpeed(s)} style={{ height: 22, padding: '0 7px', fontSize: 11.5 }}>
                {s}×
              </button>
            ))}
          </div>
        </div>
      </div>
    </>
  );
});
