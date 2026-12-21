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
        <Sessions />
        <McpAccess />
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

function download(filename: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function Backup({ spaceName }: { spaceName: string }) {
  const [file, setFile] = useState<File | null>(null);
  const [encryptedFile, setEncryptedFile] = useState(false);
  const [restorePass, setRestorePass] = useState('');
  const [check, setCheck] = useState<{ stats: Record<string, number>; createdAt: string; baseCurrency: string; encrypted?: boolean } | null>(null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<'encrypted' | 'plain'>('encrypted');
  const [pass1, setPass1] = useState('');
  const [pass2, setPass2] = useState('');
  async function readJson(): Promise<unknown> {
    if (!file) throw new Error('Choose a backup file');
    if (file.size > 70 * 1024 * 1024) throw new Error('Backup is larger than 70 MB');
    return JSON.parse(await file.text());
  }
  async function pick(f: File | null) {
    setFile(f);
    setCheck(null);
    setRestorePass('');
    setEncryptedFile(false);
    if (!f) return;
    try {
      const head = await f.slice(0, 200).text();
      setEncryptedFile(/"format"\s*:\s*"midas-backup-encrypted"/.test(head));
    } catch {
      /* ignore */
    }
  }
  const payload = (json: unknown) => (encryptedFile ? { backup: json, passphrase: restorePass } : json);
  async function validate() {
    setBusy(true);
    try {
      const json = await readJson();
      const r = await api.post<{ stats: Record<string, number>; createdAt: string; baseCurrency: string; encrypted: boolean }>('/api/backup/validate', payload(json));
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
      const body = encryptedFile ? { name, backup: json, passphrase: restorePass } : { name, backup: json };
      const r = await api.post<{ space: { id: string; name: string } }>('/api/backup/restore', body);
      await refreshAuth();
      toast({ kind: 'success', title: `Restored into new space “${r.space.name}”`, body: 'Balances were re-verified against the backup. Your existing spaces were not changed.' });
      setCheck(null);
      setFile(null);
      setRestorePass('');
    } catch (e) {
      toast({ kind: 'error', title: 'Restore failed — nothing was changed', body: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }
  async function encryptedDownload(e: FormEvent) {
    e.preventDefault();
    if (pass1.length < 10) return toast({ kind: 'error', title: 'Passphrase too short', body: 'Use at least 10 characters.' });
    if (pass1 !== pass2) return toast({ kind: 'error', title: 'Passphrases do not match' });
    setBusy(true);
    try {
      const st = await fetch('/api/auth/state').then((r) => r.json() as Promise<{ csrf: string }>);
      const r = await fetch('/api/backup/encrypted', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-MIDAS-CSRF': st.csrf },
        body: JSON.stringify({ passphrase: pass1 }),
        credentials: 'same-origin',
      });
      if (!r.ok) throw new Error(((await r.json().catch(() => null)) as { error?: { message?: string } } | null)?.error?.message ?? 'Backup failed');
      const disp = r.headers.get('content-disposition') ?? '';
      download(/filename="([^"]+)"/.exec(disp)?.[1] ?? 'midas-backup.encrypted.json', await r.text());
      toast({ kind: 'success', title: 'Encrypted backup downloaded', body: 'Keep the passphrase somewhere safe — MIDAS cannot recover it.' });
      setPass1('');
      setPass2('');
      invalidate();
    } catch (err) {
      toast({ kind: 'error', title: 'Backup failed', body: (err as Error).message });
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
            Download a complete, checksummed backup of <strong>{spaceName}</strong>.
          </p>
          <div className="seg" role="group" aria-label="Backup format" style={{ alignSelf: 'flex-start' }}>
            <button type="button" aria-pressed={mode === 'encrypted'} onClick={() => setMode('encrypted')}>
              Encrypted (recommended)
            </button>
            <button type="button" aria-pressed={mode === 'plain'} onClick={() => setMode('plain')}>
              Plain JSON
            </button>
          </div>
          {mode === 'encrypted' ? (
            <form className="stack" style={{ gap: 8 }} onSubmit={encryptedDownload}>
              <label className="field">
                <span>Backup passphrase (10+ characters)</span>
                <input className="input" type="password" autoComplete="new-password" value={pass1} onChange={(e) => setPass1(e.target.value)} minLength={10} required data-testid="backup-pass" />
              </label>
              <label className="field">
                <span>Repeat passphrase</span>
                <input className="input" type="password" autoComplete="new-password" value={pass2} onChange={(e) => setPass2(e.target.value)} required data-testid="backup-pass2" />
              </label>
              <span className="hint">scrypt + AES-256-GCM. Anyone without the passphrase sees only ciphertext. A lost passphrase cannot be recovered.</span>
              <button type="submit" className="btn primary" disabled={busy} style={{ alignSelf: 'flex-start' }} data-testid="backup-encrypted">
                Download encrypted backup
              </button>
            </form>
          ) : (
            <>
              <div className="notice coral" role="note">
                <span aria-hidden="true">!</span>
                <span>A plain backup is readable by anyone who gets the file: every account, amount and description. Store it somewhere private, or choose an encrypted backup.</span>
              </div>
              <a className="btn" href="/api/backup" download style={{ alignSelf: 'flex-start' }} data-testid="backup-download">
                Download plain backup
              </a>
            </>
          )}
        </div>
        <div className="stack">
          <p className="muted" style={{ margin: 0 }}>Restoring always creates a new space after validating every entry and checksum. It never overwrites existing data.</p>
          <input type="file" accept="application/json,.json" aria-label="Backup file" onChange={(e) => pick(e.target.files?.[0] ?? null)} data-testid="restore-file" />
          {encryptedFile && (
            <label className="field">
              <span>This backup is encrypted — passphrase</span>
              <input className="input" type="password" autoComplete="off" value={restorePass} onChange={(e) => setRestorePass(e.target.value)} data-testid="restore-pass" />
            </label>
          )}
          <div className="row">
            <button type="button" className="btn" disabled={!file || busy || (encryptedFile && !restorePass)} onClick={validate} data-testid="restore-validate">
              Validate
            </button>
          </div>
          {check && (
            <div className="notice cyan" style={{ flexDirection: 'column' }}>
              <span>
                ✓ Valid {check.encrypted ? 'encrypted ' : ''}backup from {check.createdAt.slice(0, 10)} · {check.baseCurrency} · {Object.entries(check.stats)
                  .filter(([, v]) => typeof v === 'number')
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

interface SessionRow {
  handle: string;
  current: boolean;
  createdAt: string;
  lastSeen: string;
  idleExpiresAt: string;
  absoluteExpiresAt: string;
}

const fmtWhen = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

function Sessions() {
  const { data, reload } = useApi<{ sessions: SessionRow[] }>('/api/auth/sessions');
  async function revoke(s: SessionRow) {
    if (s.current && !confirm('Sign out this browser?')) return;
    try {
      const r = await api.del<{ signedOut: boolean }>(`/api/auth/sessions/${s.handle}`);
      if (r.signedOut) return refreshAuth();
      toast({ kind: 'success', title: 'Session signed out' });
      reload();
    } catch (e) {
      toast({ kind: 'error', title: 'Could not sign out session', body: (e as Error).message });
    }
  }
  async function revokeOthers() {
    const r = await api.post<{ revoked: number }>('/api/auth/sessions/revoke-others', {});
    toast({ kind: 'success', title: r.revoked ? `Signed out ${r.revoked} other session(s)` : 'No other sessions' });
    reload();
  }
  const others = (data?.sessions ?? []).filter((s) => !s.current).length;
  return (
    <section className="panel" aria-labelledby="ses-h">
      <div className="spread" style={{ marginBottom: 10 }}>
        <div className="eyebrow" id="ses-h">
          Signed-in sessions
        </div>
        <button type="button" className="btn sm" disabled={!others} onClick={revokeOthers} data-testid="revoke-others">
          Sign out other sessions
        </button>
      </div>
      <div className="table-wrap">
        <table className="ledger" aria-label="Active sessions">
          <thead>
            <tr>
              <th>Session</th>
              <th>Signed in</th>
              <th>Last active</th>
              <th>Expires</th>
              <th>
                <span className="sr-only">Action</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {(data?.sessions ?? []).map((s) => (
              <tr key={s.handle} data-testid="session-row">
                <td>
                  <span className="mono">{s.handle}</span> {s.current && <span className="tag mint">this browser</span>}
                </td>
                <td className="num faint">{fmtWhen(s.createdAt)}</td>
                <td className="num faint">{fmtWhen(s.lastSeen)}</td>
                <td className="num faint">{fmtWhen(s.idleExpiresAt)}</td>
                <td style={{ textAlign: 'right' }}>
                  <button type="button" className="btn sm ghost" onClick={() => revoke(s)}>
                    Sign out
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="hint" style={{ marginBottom: 0 }}>
        Sessions are stored as hashes on this computer and survive a server restart. They expire after 12 hours without activity or 7 days at most. Every browser profile or device signs in separately; tabs share a session.
      </p>
    </section>
  );
}

function McpAccess() {
  const { data, reload } = useApi<{ spaces: { id: string; name: string; kind: string; allowed: boolean; locked: boolean }[] }>('/api/ai/mcp-access');
  async function toggle(id: string, allowed: boolean) {
    if (allowed && !confirm('Allow MCP clients (Claude Code, Codex, OpenCode) started on this computer to read this space and create pending proposals? Their AI provider will receive the tool outputs they request.')) return;
    try {
      await api.put('/api/ai/mcp-access', { spaceId: id, allowed });
      reload();
    } catch (e) {
      toast({ kind: 'error', title: 'Not changed', body: (e as Error).message });
    }
  }
  return (
    <section className="panel" id="mcp" aria-labelledby="mcp-h">
      <div className="eyebrow" id="mcp-h" style={{ marginBottom: 10 }}>
        AI &amp; MCP access
      </div>
      <p className="muted" style={{ marginTop: 0 }}>
        Coding assistants connect through the MIDAS MCP server, one space per connection (set with <span className="mono">MIDAS_SPACE</span>). The fictional showcase is always available. Your own spaces stay closed until you allow them here; tools are read-only and proposals still need your approval.
      </p>
      <div className="stack" style={{ gap: 6 }}>
        {(data?.spaces ?? []).map((s) => (
          <div key={s.id} className="spread" style={{ padding: '8px 0', borderBottom: '1px solid var(--line)' }}>
            <div style={{ minWidth: 0 }}>
              <strong>{s.name}</strong> <span className="mono faint" style={{ fontSize: 11.5 }}>{s.id}</span>
            </div>
            {s.locked ? (
              <span className="tag violet">always on · fictional</span>
            ) : (
              <label className="check">
                <input type="checkbox" checked={s.allowed} onChange={(e) => toggle(s.id, e.target.checked)} data-testid={`mcp-allow-${s.id}`} /> {s.allowed ? 'MCP access on' : 'MCP access off'}
              </label>
            )}
          </div>
        ))}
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
