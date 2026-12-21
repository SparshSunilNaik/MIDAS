import { type FormEvent, useEffect, useState } from 'react';
import { refreshAuth } from '../App.tsx';
import { api, ApiError } from '../lib/api.ts';
import { navigate } from '../lib/router.tsx';
import { invalidate, setPrefs, toast, useStore } from '../lib/store.ts';
import { useApi } from '../lib/useApi.ts';

const CURRENCIES = ['INR', 'USD', 'EUR', 'GBP', 'JPY', 'SGD', 'AED', 'KWD', 'BHD', 'CHF', 'AUD', 'CAD'];

export function SettingsPage() {
  const auth = useStore((s) => s.auth);
  const prefs = useStore((s) => s.prefs);
  const active = auth.spaces.find((s) => s.id === auth.activeSpace);
  useEffect(() => {
    if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
  }, []);
  return (
    <div className="page" style={{ maxWidth: 1040 }}>
      <div className="page-head">
        <div>
          <span className="eyebrow">City hall</span>
          <h1 className="page-title" style={{ marginTop: 10 }}>
            <em>Settings</em>
          </h1>
          <p className="page-sub">Signed in as {auth.displayName ?? 'owner'} · local single-user mode · time zone {auth.timeZone}.</p>
        </div>
        <button
          type="button"
          className="btn"
          onClick={async () => {
            await api.post('/api/auth/logout', {});
            await refreshAuth();
          }}
        >
          Sign out
        </button>
      </div>
      <div className="stack" style={{ gap: 16 }}>
        <Spaces />
        <section className="panel" aria-labelledby="pref-h">
          <div className="eyebrow" id="pref-h" style={{ marginBottom: 12 }}>
            Display &amp; motion
          </div>
          <div className="stack" style={{ gap: 10 }}>
            <label className="check">
              <input type="checkbox" checked={prefs.reducedMotion} onChange={(e) => setPrefs({ reducedMotion: e.target.checked })} data-testid="pref-reduced-motion" /> Reduced motion — couriers appear at their destination without walking; the city stops ambient animation
            </label>
            <label className="check">
              <input type="checkbox" checked={prefs.highContrast} onChange={(e) => setPrefs({ highContrast: e.target.checked })} /> High-contrast interface
            </label>
            <label className="check">
              <input type="checkbox" checked={prefs.paused} onChange={(e) => setPrefs({ paused: e.target.checked })} /> Pause city animation (static frame, near-zero CPU)
            </label>
          </div>
        </section>
        <Backup spaceName={active?.name ?? ''} />
        <Security />
        <Integrity />
        <AuditLog />
        <section className="panel" aria-labelledby="priv-h">
          <div className="eyebrow" id="priv-h" style={{ marginBottom: 10 }}>
            Privacy
          </div>
          <ul className="muted" style={{ margin: 0, paddingLeft: 18, lineHeight: 1.7 }}>
            <li>All data lives in SQLite files on this computer. No telemetry, analytics or cloud sync.</li>
            <li>MIDAS never connects to banks, never moves money and never places trades. Entries are records you create.</li>
            <li>AI: the deterministic analyst runs inside MIDAS. Ollama (local) is used only after you enable it. Claude Code, Codex and OpenCode connect from their own CLIs via MCP — MIDAS never launches them.</li>
            <li>The showcase space is entirely fictional and can be reset at any time.</li>
          </ul>
        </section>
      </div>
    </div>
  );
}

function Spaces() {
  const auth = useStore((s) => s.auth);
  const [name, setName] = useState('');
  const [cur, setCur] = useState('INR');
  const [template, setTemplate] = useState<'starter' | 'empty'>('starter');
  const [busy, setBusy] = useState(false);
  async function create(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await api.post('/api/spaces', { name, baseCurrency: cur, template });
      await refreshAuth();
      invalidate();
      toast({ kind: 'success', title: `Space “${name}” created`, body: 'You are now in your own private finance space. Add accounts in the Ledger to begin.' });
      navigate('/ledger');
    } catch (e2) {
      toast({ kind: 'error', title: 'Not created', body: e2 instanceof ApiError ? e2.message : 'Failed' });
    } finally {
      setBusy(false);
    }
  }
  async function activate(id: string) {
    await api.post(`/api/spaces/${id}/activate`, {});
    await refreshAuth();
    invalidate();
  }
  async function resetShowcase() {
    if (!confirm('Reset the showcase? All showcase data is regenerated from scratch. Your own spaces are not touched.')) return;
    await api.post('/api/spaces/showcase/reset', { confirm: true });
    await refreshAuth();
    invalidate();
    toast({ kind: 'success', title: 'Showcase reset', body: 'Fresh fictional data generated.' });
  }
  async function remove(id: string, spaceName: string) {
    const typed = prompt(`Delete “${spaceName}” permanently? Type its name to confirm. Download a backup first if you may need it.`);
    if (typed === null) return;
    try {
      await api.del(`/api/spaces/${id}`, { confirmName: typed });
      await refreshAuth();
      invalidate();
      toast({ kind: 'success', title: 'Space deleted' });
    } catch (e) {
      toast({ kind: 'error', title: 'Not deleted', body: (e as Error).message });
    }
  }
  return (
    <section className="panel" id="spaces" aria-labelledby="sp-h">
      <div className="eyebrow" id="sp-h" style={{ marginBottom: 12 }}>
        Finance spaces
      </div>
      <p className="muted" style={{ marginTop: 0 }}>
        Each space is a separate ledger stored in its own file. Use the showcase to explore; create your own space for real records.
      </p>
      <div className="stack" style={{ gap: 6, marginBottom: 16 }}>
        {auth.spaces.map((s) => (
          <div key={s.id} className="spread" style={{ padding: '8px 0', borderBottom: '1px solid var(--line)' }}>
            <div>
              <strong>{s.name}</strong>{' '}
              <span className={`tag ${s.kind === 'showcase' ? 'violet' : s.kind === 'restored' ? 'cyan' : 'gold'}`}>{s.kind === 'showcase' ? 'demo · fictional' : s.kind}</span>{' '}
              <span className="faint" style={{ fontSize: 12 }}>
                {s.baseCurrency}
              </span>
            </div>
            <div className="row" style={{ gap: 6 }}>
              {s.id === auth.activeSpace ? (
                <span className="tag mint">active</span>
              ) : (
                <button type="button" className="btn sm" onClick={() => activate(s.id)}>
                  Open
                </button>
              )}
              {s.kind === 'showcase' ? (
                <button type="button" className="btn sm ghost" onClick={resetShowcase}>
                  Reset
                </button>
              ) : (
                <button type="button" className="btn sm ghost" onClick={() => remove(s.id, s.name)}>
                  Delete
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
      <form onSubmit={create} className="row wrap" style={{ alignItems: 'flex-end', gap: 10 }}>
        <label className="field" style={{ flex: '1 1 220px' }}>
          <span>New space name</span>
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} required maxLength={60} placeholder="e.g. My finances" data-testid="space-name" />
        </label>
        <label className="field" style={{ width: 120 }}>
          <span>Base currency</span>
          <select className="input" value={cur} onChange={(e) => setCur(e.target.value)}>
            {CURRENCIES.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
        <label className="field" style={{ width: 200 }}>
          <span>Start with</span>
          <select className="input" value={template} onChange={(e) => setTemplate(e.target.value as 'starter' | 'empty')}>
            <option value="starter">Starter categories</option>
            <option value="empty">Nothing (empty chart)</option>
          </select>
        </label>
        <button type="submit" className="btn primary" disabled={busy} data-testid="space-create">
          Create my space
        </button>
      </form>
    </section>
  );
}

function Backup({ spaceName }: { spaceName: string }) {
  const [file, setFile] = useState<File | null>(null);
  const [check, setCheck] = useState<{ stats: Record<string, number>; createdAt: string; baseCurrency: string } | null>(null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  async function readJson(): Promise<unknown> {
    if (!file) throw new Error('Choose a backup file');
    if (file.size > 50 * 1024 * 1024) throw new Error('Backup is larger than 50 MB');
    return JSON.parse(await file.text());
  }
  async function validate() {
    setBusy(true);
    try {
      const json = await readJson();
      const r = await api.post<{ stats: Record<string, number>; createdAt: string; baseCurrency: string }>('/api/backup/validate', json);
      setCheck(r);
      setName(`Restored ${new Date().toISOString().slice(0, 10)}`);
    } catch (e) {
      setCheck(null);
      toast({ kind: 'error', title: 'Backup rejected', body: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }
  async function restore() {
    setBusy(true);
    try {
      const json = await readJson();
      const r = await api.post<{ space: { id: string; name: string } }>('/api/backup/restore', { name, backup: json });
      await refreshAuth();
      toast({ kind: 'success', title: `Restored into new space “${r.space.name}”`, body: 'Balances were re-verified against the backup. Your existing spaces were not changed.' });
      setCheck(null);
      setFile(null);
    } catch (e) {
      toast({ kind: 'error', title: 'Restore failed — nothing was changed', body: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="panel" id="backup" aria-labelledby="bk-h">
      <div className="eyebrow" id="bk-h" style={{ marginBottom: 12 }}>
        Backup &amp; restore
      </div>
      <div className="grid g2">
        <div className="stack">
          <p className="muted" style={{ margin: 0 }}>
            Download a complete, checksummed JSON backup of <strong>{spaceName}</strong>. It contains your financial records — store it somewhere private.
          </p>
          <a className="btn primary" href="/api/backup" download style={{ alignSelf: 'flex-start' }} data-testid="backup-download">
            Download backup
          </a>
        </div>
        <div className="stack">
          <p className="muted" style={{ margin: 0 }}>Restoring always creates a new space after validating every entry and checksum. It never overwrites existing data.</p>
          <input
            type="file"
            accept="application/json,.json"
            aria-label="Backup file"
            onChange={(e) => {
              setFile(e.target.files?.[0] ?? null);
              setCheck(null);
            }}
            data-testid="restore-file"
          />
          <div className="row">
            <button type="button" className="btn" disabled={!file || busy} onClick={validate} data-testid="restore-validate">
              Validate
            </button>
          </div>
          {check && (
            <div className="notice cyan" style={{ flexDirection: 'column' }}>
              <span>
                ✓ Valid backup from {check.createdAt.slice(0, 10)} · {check.baseCurrency} · {Object.entries(check.stats)
                  .map(([k, v]) => `${v} ${k}`)
                  .join(', ')}
              </span>
              <label className="field">
                <span>New space name</span>
                <input className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} />
              </label>
              <button type="button" className="btn primary" disabled={busy} onClick={restore} style={{ alignSelf: 'flex-start' }} data-testid="restore-confirm">
                Restore into new space
              </button>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

function Security() {
  const [cur, setCur] = useState('');
  const [next, setNext] = useState('');
  async function change(e: FormEvent) {
    e.preventDefault();
    try {
      await api.post('/api/auth/passphrase', { current: cur, next });
      toast({ kind: 'success', title: 'Passphrase changed', body: 'All sessions were signed out.' });
      await refreshAuth();
    } catch (e2) {
      toast({ kind: 'error', title: 'Not changed', body: e2 instanceof ApiError ? e2.message : 'Failed' });
    }
  }
  return (
    <section className="panel" aria-labelledby="sec-h">
      <div className="eyebrow" id="sec-h" style={{ marginBottom: 12 }}>
        Security
      </div>
      <form onSubmit={change} className="row wrap" style={{ alignItems: 'flex-end', gap: 10 }}>
        <label className="field" style={{ flex: '1 1 200px' }}>
          <span>Current passphrase</span>
          <input className="input" type="password" value={cur} onChange={(e) => setCur(e.target.value)} autoComplete="current-password" required />
        </label>
        <label className="field" style={{ flex: '1 1 200px' }}>
          <span>New passphrase (10+ characters)</span>
          <input className="input" type="password" value={next} onChange={(e) => setNext(e.target.value)} minLength={10} autoComplete="new-password" required />
        </label>
        <button type="submit" className="btn">
          Change passphrase
        </button>
      </form>
      <p className="hint" style={{ marginBottom: 0 }}>
        Sessions expire after 12 hours idle or 7 days. MIDAS listens on 127.0.0.1 only and rejects requests from other hosts and origins.
      </p>
    </section>
  );
}

function Integrity() {
  const { data, reload } = useApi<{ ok: boolean; problems: string[] }>('/api/integrity');
  return (
    <section className="panel" aria-labelledby="int-h">
      <div className="spread">
        <div className="eyebrow" id="int-h">
          Ledger integrity
        </div>
        <button type="button" className="btn sm" onClick={reload}>
          Re-check
        </button>
      </div>
      {data && (
        <p className={data.ok ? 'pos' : 'neg'} style={{ marginBottom: 0 }} data-testid="integrity">
          {data.ok ? '✓ Every entry balances, no mixed currencies, total debits equal total credits.' : `✗ ${data.problems.length} problem(s): ${data.problems.slice(0, 5).join('; ')}`}
        </p>
      )}
    </section>
  );
}

function AuditLog() {
  const [open, setOpen] = useState(false);
  const { data } = useApi<{ audit: { id: number; at: string; actor: string; action: string; entity_type: string; entity_id: string | null }[] }>(open ? '/api/audit?limit=60' : null, [open]);
  return (
    <section className="panel" aria-labelledby="aud-h">
      <div className="spread">
        <div className="eyebrow" id="aud-h">
          Audit log
        </div>
        <button type="button" className="btn sm" onClick={() => setOpen(!open)} aria-expanded={open}>
          {open ? 'Hide' : 'Show recent'}
        </button>
      </div>
      {open && (
        <div className="table-wrap" style={{ marginTop: 12, maxHeight: 360, overflowY: 'auto' }}>
          <table className="ledger">
            <thead>
              <tr>
                <th>When</th>
                <th>Actor</th>
                <th>Action</th>
                <th>Entity</th>
              </tr>
            </thead>
            <tbody>
              {data?.audit.map((a) => (
                <tr key={a.id}>
                  <td className="mono faint">{a.at.replace('T', ' ').slice(0, 19)}</td>
                  <td>{a.actor}</td>
                  <td>{a.action}</td>
                  <td className="mono faint">{a.entity_id ?? a.entity_type}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
