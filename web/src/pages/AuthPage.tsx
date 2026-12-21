import { type FormEvent, useEffect, useRef, useState } from 'react';
import { Glyph } from '../App.tsx';
import { CityEngine } from '../city/engine.ts';
import { DEFAULT_STATE } from '../city/world.ts';
import { api, ApiError } from '../lib/api.ts';
import { navigate, useSearch } from '../lib/router.tsx';

function ArtCity() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let engine: CityEngine | null = null;
    try {
      engine = new CityEngine(ref.current!, {});
      engine.setState({ ...DEFAULT_STATE, liquidTier: 3, incomeLevel: 0.8, archiveTier: 3, goals: [{ name: 'a', stage: 'mature' }, { name: 'b', stage: 'young' }, { name: 'c', stage: 'complete' }], stalls: [{ label: '', lamp: 'ok' }, { label: '', lamp: 'warning' }, { label: '', lamp: 'ok' }, { label: '', lamp: 'ok' }], forecastTrend: 'up', portfolioTrend: 'up' });
      engine.resetView();
    } catch {
      /* canvas unavailable: decorative only */
    }
    const onResize = () => engine?.resize();
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      engine?.destroy();
    };
  }, []);
  return <canvas ref={ref} aria-hidden="true" />;
}

export function AuthPage({ needsSetup, onDone }: { needsSetup: boolean; onDone: () => void }) {
  const search = useSearch();
  const [code, setCode] = useState(search.get('setup') ?? '');
  const [name, setName] = useState('');
  const [pass, setPass] = useState('');
  const [pass2, setPass2] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    if (needsSetup && pass !== pass2) return setErr('Passphrases do not match');
    setBusy(true);
    try {
      if (needsSetup) await api.post('/api/auth/setup', { setupCode: code.trim(), displayName: name.trim() || 'Owner', passphrase: pass });
      else await api.post('/api/auth/login', { passphrase: pass });
      navigate('/', true);
      onDone();
    } catch (e2) {
      setErr(e2 instanceof ApiError ? e2.message : 'Something went wrong');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth">
      <div className="auth-art">
        <ArtCity />
        <div className="city-vignette" />
      </div>
      <form className="auth-form" onSubmit={submit} aria-labelledby="auth-title">
        <div className="row" style={{ gap: 10 }}>
          <Glyph size={22} />
          <span className="display" style={{ fontSize: 22, letterSpacing: '0.32em' }}>
            MIDAS
          </span>
        </div>
        <h1 id="auth-title" className="page-title">
          {needsSetup ? (
            <>
              Found your <em>city</em>.
            </>
          ) : (
            <>
              Welcome <em>back</em>.
            </>
          )}
        </h1>
        <p className="page-sub" style={{ marginTop: 0 }}>
          {needsSetup
            ? 'MIDAS is a private, local finance ledger. Create the owner passphrase that protects this machine’s MIDAS data. Everything stays on this computer.'
            : 'Every transaction has a story. Sign in to continue.'}
        </p>
        {needsSetup && (
          <>
            <label className="field">
              <span>Setup code (printed in the terminal that started MIDAS)</span>
              <input className="input mono" value={code} onChange={(e) => setCode(e.target.value)} autoComplete="off" required data-testid="setup-code" />
            </label>
            <label className="field">
              <span>Your name (shown only to you)</span>
              <input className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} autoComplete="nickname" data-testid="setup-name" />
            </label>
          </>
        )}
        <label className="field">
          <span>Passphrase</span>
          <input className="input" type="password" value={pass} onChange={(e) => setPass(e.target.value)} minLength={needsSetup ? 10 : 1} required autoComplete={needsSetup ? 'new-password' : 'current-password'} data-testid="passphrase" />
          {needsSetup && <span className="hint">At least 10 characters. A short sentence works well. It cannot be recovered — keep it safe.</span>}
        </label>
        {needsSetup && (
          <label className="field">
            <span>Repeat passphrase</span>
            <input className="input" type="password" value={pass2} onChange={(e) => setPass2(e.target.value)} required autoComplete="new-password" data-testid="passphrase2" />
          </label>
        )}
        {err && (
          <div className="notice coral" role="alert">
            {err}
          </div>
        )}
        <button className="btn primary" type="submit" disabled={busy} style={{ height: 42 }} data-testid="auth-submit">
          {busy ? 'One moment…' : needsSetup ? 'Create profile & enter' : 'Sign in'}
        </button>
        <p className="hint">
          MIDAS records and analyses finances you enter or import. It never connects to banks, never moves money and sends nothing to the internet unless you explicitly enable an integration.
        </p>
      </form>
    </div>
  );
}
