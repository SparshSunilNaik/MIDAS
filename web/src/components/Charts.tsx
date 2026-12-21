/** Small, dependency-free SVG charts tuned for the MIDAS palette. */
import { type ReactNode, useId, useState } from 'react';
import { formatMoney } from '../lib/format.ts';

export interface Series {
  name: string;
  color: string;
  values: number[];
  dashed?: boolean;
  area?: boolean;
}

interface LineProps {
  labels: string[];
  series: Series[];
  currency: string;
  height?: number;
  band?: { low: number[]; high: number[]; color: string };
  zeroLine?: boolean;
  title: string;
  description?: string;
}

function niceScale(min: number, max: number) {
  if (min === max) {
    min -= 1;
    max += 1;
  }
  const span = max - min;
  const step = 10 ** Math.floor(Math.log10(span / 4));
  const err = span / 4 / step;
  const mult = err >= 7.5 ? 10 : err >= 3 ? 5 : err >= 1.5 ? 2 : 1;
  // axis values are money in minor units: never smaller than one minor unit
  const s = Math.max(1, Math.round(step * mult));
  return { lo: Math.floor(min / s) * s, hi: Math.max(Math.ceil(max / s) * s, Math.floor(min / s) * s + s), step: s };
}

export function LineChart({ labels, series, currency, height = 220, band, zeroLine, title, description }: LineProps) {
  const id = useId();
  const [hover, setHover] = useState<number | null>(null);
  const W = 720;
  const H = height;
  const pad = { l: 64, r: 12, t: 12, b: 26 };
  const all = series.flatMap((s) => s.values).concat(band ? [...band.low, ...band.high] : []);
  if (zeroLine) all.push(0);
  const { lo, hi, step } = niceScale(Math.min(...all), Math.max(...all));
  const x = (i: number) => pad.l + (labels.length <= 1 ? 0 : (i / (labels.length - 1)) * (W - pad.l - pad.r));
  const y = (v: number) => pad.t + (1 - (v - lo) / (hi - lo || 1)) * (H - pad.t - pad.b);
  const ticks: number[] = [];
  for (let v = lo; v <= hi + step / 2; v += step) ticks.push(v);
  const path = (vals: number[]) => vals.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('');
  const every = Math.max(1, Math.ceil(labels.length / 8));
  return (
    <figure className="chart" style={{ margin: 0 }}>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-labelledby={`${id}-t`} onMouseLeave={() => setHover(null)}>
        <title id={`${id}-t`}>{title}</title>
        {description && <desc>{description}</desc>}
        <defs>
          {series.map((s, si) => (
            <linearGradient key={s.name} id={`${id}-g${si}`} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0" stopColor={s.color} stopOpacity="0.22" />
              <stop offset="1" stopColor={s.color} stopOpacity="0" />
            </linearGradient>
          ))}
        </defs>
        <g className="axis">
          {ticks.map((t) => (
            <g key={t}>
              <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} stroke="rgba(168,181,201,0.09)" />
              <text x={pad.l - 10} y={y(t) + 3.5} textAnchor="end">
                {formatMoney(t, currency, { abbreviate: true })}
              </text>
            </g>
          ))}
          {labels.map((l, i) =>
            i % every === 0 || i === labels.length - 1 ? (
              <text key={`${l}-${i}`} x={x(i)} y={H - 6} textAnchor="middle">
                {l}
              </text>
            ) : null,
          )}
        </g>
        {zeroLine && lo < 0 && <line x1={pad.l} x2={W - pad.r} y1={y(0)} y2={y(0)} stroke="rgba(242,240,234,0.35)" strokeDasharray="2 3" />}
        {band && (
          <path
            d={`${path(band.high)}${band.low
              .map((v, i) => ({ v, i }))
              .reverse()
              .map(({ v, i }) => `L${x(i).toFixed(1)},${y(v).toFixed(1)}`)
              .join('')}Z`}
            fill={band.color}
            opacity={0.12}
          />
        )}
        {series.map((s, si) => (
          <g key={s.name}>
            {s.area && <path d={`${path(s.values)}L${x(s.values.length - 1)},${y(Math.max(lo, 0))}L${x(0)},${y(Math.max(lo, 0))}Z`} fill={`url(#${id}-g${si})`} />}
            <path d={path(s.values)} fill="none" stroke={s.color} strokeWidth={1.75} strokeDasharray={s.dashed ? '5 4' : undefined} strokeLinejoin="round" />
          </g>
        ))}
        {labels.map((l, i) => (
          <rect key={`h-${l}-${i}`} x={x(i) - (W - pad.l) / labels.length / 2} y={pad.t} width={(W - pad.l) / labels.length} height={H - pad.t - pad.b} fill="transparent" role="presentation" onMouseEnter={() => setHover(i)} />
        ))}
        {hover !== null && (
          <g pointerEvents="none">
            <line x1={x(hover)} x2={x(hover)} y1={pad.t} y2={H - pad.b} stroke="rgba(232,193,118,0.5)" />
            {series.map((s) => (
              <circle key={s.name} cx={x(hover)} cy={y(s.values[hover] ?? 0)} r={3} fill={s.color} stroke="#080B16" strokeWidth={1.5} />
            ))}
          </g>
        )}
      </svg>
      <figcaption className="row spread" style={{ marginTop: 8, minHeight: 20 }}>
        <div className="legend">
          {series.map((s) => (
            <span key={s.name}>
              <i style={{ background: s.color, height: s.dashed ? 1 : 2 }} />
              {s.name}
            </span>
          ))}
        </div>
        {hover !== null && (
          <div className="legend num" aria-live="off">
            <strong style={{ color: 'var(--text)' }}>{labels[hover]}</strong>
            {series.map((s) => (
              <span key={s.name}>
                {s.name}: {formatMoney(s.values[hover] ?? 0, currency)}
              </span>
            ))}
          </div>
        )}
      </figcaption>
    </figure>
  );
}

interface BarsProps {
  labels: string[];
  a: { name: string; color: string; values: number[] };
  b: { name: string; color: string; values: number[] };
  currency: string;
  height?: number;
  title: string;
}

export function PairBars({ labels, a, b, currency, height = 200, title }: BarsProps) {
  const id = useId();
  const [hover, setHover] = useState<number | null>(null);
  const W = 720;
  const H = height;
  const pad = { l: 64, r: 8, t: 10, b: 26 };
  const max = Math.max(1, ...a.values, ...b.values);
  const { hi, step } = niceScale(0, max);
  const bw = (W - pad.l - pad.r) / labels.length;
  const y = (v: number) => pad.t + (1 - v / hi) * (H - pad.t - pad.b);
  const ticks: number[] = [];
  for (let v = 0; v <= hi + step / 2; v += step) ticks.push(v);
  return (
    <figure className="chart" style={{ margin: 0 }}>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-labelledby={`${id}-t`} onMouseLeave={() => setHover(null)}>
        <title id={`${id}-t`}>{title}</title>
        <g className="axis">
          {ticks.map((t) => (
            <g key={t}>
              <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} stroke="rgba(168,181,201,0.09)" />
              <text x={pad.l - 10} y={y(t) + 3.5} textAnchor="end">
                {formatMoney(t, currency, { abbreviate: true })}
              </text>
            </g>
          ))}
          {labels.map((l, i) => (
            <text key={`${l}-${i}`} x={pad.l + bw * i + bw / 2} y={H - 6} textAnchor="middle">
              {l}
            </text>
          ))}
        </g>
        {labels.map((l, i) => {
          const x0 = pad.l + bw * i + bw * 0.18;
          const w = (bw * 0.64) / 2 - 1;
          return (
            <g key={`b-${l}-${i}`} role="presentation" onMouseEnter={() => setHover(i)} opacity={hover === null || hover === i ? 1 : 0.45}>
              <rect x={pad.l + bw * i} y={pad.t} width={bw} height={H - pad.t - pad.b} fill="transparent" />
              <rect x={x0} y={y(a.values[i] ?? 0)} width={w} height={Math.max(0, H - pad.b - y(a.values[i] ?? 0))} fill={a.color} rx={1} />
              <rect x={x0 + w + 2} y={y(b.values[i] ?? 0)} width={w} height={Math.max(0, H - pad.b - y(b.values[i] ?? 0))} fill={b.color} rx={1} />
            </g>
          );
        })}
      </svg>
      <figcaption className="row spread" style={{ marginTop: 8, minHeight: 20 }}>
        <div className="legend">
          <span>
            <i style={{ background: a.color }} />
            {a.name}
          </span>
          <span>
            <i style={{ background: b.color }} />
            {b.name}
          </span>
        </div>
        {hover !== null && (
          <div className="legend num">
            <strong style={{ color: 'var(--text)' }}>{labels[hover]}</strong>
            <span>
              {a.name}: {formatMoney(a.values[hover] ?? 0, currency)}
            </span>
            <span>
              {b.name}: {formatMoney(b.values[hover] ?? 0, currency)}
            </span>
          </div>
        )}
      </figcaption>
    </figure>
  );
}

export function Sparkline({ values, color = 'var(--gold)', height = 34 }: { values: number[]; color?: string; height?: number }) {
  if (values.length < 2) return null;
  const W = 120;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const y = (v: number) => 2 + (1 - (v - min) / (max - min || 1)) * (height - 4);
  const d = values.map((v, i) => `${i ? 'L' : 'M'}${((i / (values.length - 1)) * W).toFixed(1)},${y(v).toFixed(1)}`).join('');
  return (
    <svg viewBox={`0 0 ${W} ${height}`} width={W} height={height} aria-hidden="true" style={{ display: 'block' }}>
      <path d={d} fill="none" stroke={color} strokeWidth={1.5} />
    </svg>
  );
}

export function HBars({ items, currency, color = 'var(--gold)', max }: { items: { label: ReactNode; value: number; key: string }[]; currency: string; color?: string; max?: number }) {
  const m = max ?? Math.max(1, ...items.map((i) => i.value));
  return (
    <div className="stack" style={{ gap: 10 }}>
      {items.map((it) => (
        <div key={it.key}>
          <div className="spread" style={{ fontSize: 13, marginBottom: 5 }}>
            <span>{it.label}</span>
            <span className="num">{formatMoney(it.value, currency)}</span>
          </div>
          <div className="bar">
            <i style={{ width: `${Math.max(0, Math.min(100, (it.value / m) * 100))}%`, background: color }} />
          </div>
        </div>
      ))}
    </div>
  );
}
