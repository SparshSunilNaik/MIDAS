import { formatMoney } from '../lib/format.ts';
import { useStore } from '../lib/store.ts';

interface Props {
  minor: number;
  currency: string;
  signed?: boolean;
  tone?: 'auto' | 'none';
  abbreviate?: boolean;
  className?: string;
}

/** Exact, tabular money display. Colour is never the only signal: the sign is always printed. */
export function Money({ minor, currency, signed, tone = 'none', abbreviate, className = '' }: Props) {
  useStore((s) => s.prefs.privacy); // re-render when privacy mode toggles
  const cls = tone === 'auto' ? (minor > 0 ? 'pos' : minor < 0 ? 'neg' : '') : '';
  const text = formatMoney(minor, currency, { signed, abbreviate });
  const exact = abbreviate ? formatMoney(minor, currency, { signed }) : undefined;
  return (
    <span className={`num ${cls} ${className}`} title={exact}>
      {text}
    </span>
  );
}
