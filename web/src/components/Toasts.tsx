import { dismissToast, useStore } from '../lib/store.ts';

export function Toasts() {
  const toasts = useStore((s) => s.toasts);
  return (
    <div className="toasts" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast ${t.kind}`}>
          <span aria-hidden="true" className="status-glyph" style={{ color: t.kind === 'error' ? 'var(--coral)' : t.kind === 'info' ? 'var(--cyan)' : 'var(--mint)' }}>
            {t.kind === 'error' ? '!' : t.kind === 'info' ? 'i' : '✓'}
          </span>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="t-title">{t.title}</div>
            {t.body && <div className="t-body">{t.body}</div>}
            {t.action && (
              <button
                type="button"
                className="btn sm ghost"
                style={{ marginTop: 6, paddingLeft: 0, color: 'var(--gold)' }}
                onClick={() => {
                  t.action!.run();
                  dismissToast(t.id);
                }}
              >
                {t.action.label} →
              </button>
            )}
          </div>
          <button type="button" className="btn sm ghost icon" aria-label="Dismiss notification" onClick={() => dismissToast(t.id)}>
            ×
          </button>
        </div>
      ))}
    </div>
  );
}
