import '../styles/council.css';
import { useEffect, useRef, useState } from 'react';
import { drawPortrait } from '../city/council-art.ts';
import { api, ApiError, newRequestKey } from '../lib/api.ts';
import { invalidate, openEntry, toast, useStore } from '../lib/store.ts';
import { useApi } from '../lib/useApi.ts';

// ------------------------------------------------------------------ API shapes (see src/ai/*)
interface Controller {
  id: 'analyst' | 'ollama' | 'claude-code' | 'codex' | 'opencode';
  name: string;
  role: string;
  kind: 'built-in' | 'local-model' | 'mcp-client';
  installed: boolean;
  version: string | null;
  available: boolean;
  directExecution: boolean;
  directExecutionReason: string;
  billing: string;
  configFiles: { path: string; present: boolean }[];
  commands: { label: string; command: string }[];
  workflows: string[];
  models?: { name: string; parameterSize: string | null }[];
  detail?: string;
  privacy: string;
  verification: { status: 'automated-tests' | 'live-tested' | 'connection-verified' | 'configured-only'; label: string; date: string; evidence: string };
}

const VERIFY_TAG: Record<Controller['verification']['status'], string> = {
  'automated-tests': 'mint',
  'live-tested': 'mint',
  'connection-verified': 'cyan',
  'configured-only': '',
};
const VERIFY_GLYPH: Record<Controller['verification']['status'], string> = {
  'automated-tests': '✓',
  'live-tested': '✓',
  'connection-verified': '◐',
  'configured-only': '○',
};
interface Settings {
  ollamaEnabled: boolean;
  ollamaModel: string | null;
}
interface Stage {
  stage: 'tool' | 'model' | 'validate' | 'proposals' | 'compose';
  name?: string;
  at: string;
  ms: number;
  ok: boolean;
  detail?: string;
}
interface Finding {
  claim: string;
  evidence: { tool: string; detail: string }[];
  severity: 'info' | 'notice' | 'warning';
}
interface Report {
  title: string;
  summary: string;
  findings: Finding[];
  insufficientEvidence: string | null;
  suggestions: string[];
  disclaimer: string;
}
interface ReportRecord {
  id: string;
  createdAt: string;
  provider: 'analyst' | 'ollama';
  model: string | null;
  task: string;
  taskLabel: string;
  status: 'running' | 'completed' | 'failed' | 'cancelled' | 'invalid_output';
  report: Report | null;
  stages: Stage[];
  proposalIds: string[];
  rejectedSuggestions: { suggestion: unknown; reason: string }[];
  grounding: { checked: boolean; ungrounded: string[] } | null;
  error: string | null;
  rawPreview: string | null;
  durationMs: number | null;
  evidenceTools: string[];
  demo: boolean;
}
interface Proposal {
  id: string;
  createdAt: string;
  origin: string;
  kind: 'post_entry' | 'recategorize' | 'budget';
  rationale: string | null;
  status: 'pending' | 'approved' | 'rejected' | 'failed';
  decidedAt: string | null;
  result: Record<string, unknown> | null;
  preview: string;
}

const TASKS: [string, string][] = [
  ['monthly_report', 'Monthly report'],
  ['cashflow_explain', 'Explain cash-flow changes'],
  ['category_summary', 'Summarise category spending'],
  ['unusual_patterns', 'Identify unusual transactions'],
  ['budget_review', 'Review budgets'],
  ['goal_check', 'Check savings goals'],
  ['explain_entry', 'Explain a journal entry'],
  ['scenario_compare', 'Compare scenarios'],
  ['question', 'Answer a question'],
];

const SEVERITY: Record<Finding['severity'], [string, string]> = {
  info: ['●', 'Info'],
  notice: ['◆', 'Notice'],
  warning: ['▲', 'Warning'],
};

const STATUS_TAG: Record<ReportRecord['status'], [string, string]> = {
  running: ['cyan', '… Running'],
  completed: ['mint', '✓ Completed'],
  failed: ['coral', '✗ Failed'],
  cancelled: ['', '■ Cancelled'],
  invalid_output: ['amber', '! Invalid model output'],
};

async function copy(text: string) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
  }
  toast(
    { kind: 'info', title: 'Copied to clipboard', body: text.length > 80 ? `${text.slice(0, 80)}…` : text },
    2500,
  );
}

function Portrait({ id, online }: { id: string; online: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const reduced = useStore((s) => s.prefs.reducedMotion);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    let tick = 0;
    drawPortrait(c, id, online, 0);
    if (reduced || id !== 'ollama') return;
    const t = setInterval(() => drawPortrait(c, id, online, ++tick), 450);
    return () => clearInterval(t);
  }, [id, online, reduced]);
  return (
    <span aria-hidden="true" style={{ display: 'contents' }}>
      <canvas ref={ref} />
    </span>
  );
}

function CommandLine({ label, command }: { label: string; command: string }) {
  return (
    <div className="stack" style={{ gap: 4 }}>
      <span className="hint">{label}</span>
      <div className="cmd">
        <code>{command}</code>
        <button
          type="button"
          className="btn sm"
          onClick={() => copy(command)}
          aria-label={`Copy command: ${label}`}
        >
          Copy
        </button>
      </div>
    </div>
  );
}

function ControllerDetail({ c }: { c: Controller }) {
  return (
    <div className="stack" style={{ gap: 14 }} data-testid="controller-detail">
      <div className="spread" style={{ alignItems: 'flex-start', flexWrap: 'wrap' }}>
        <div>
          <h2 className="display" style={{ margin: 0, fontSize: 30, fontWeight: 400 }}>
            {c.name}
          </h2>
          <span className="muted">{c.role}</span>
        </div>
        <div className="row wrap" style={{ gap: 6 }}>
          <span className={`tag ${c.available ? 'mint' : 'coral'}`}>
            {c.available ? '● Available' : '○ Unavailable'}
          </span>
          <span className="tag">{c.kind}</span>
          <span className={`tag ${c.directExecution ? 'gold' : ''}`}>
            {c.directExecution ? 'Runs from MIDAS' : 'Not launched by MIDAS'}
          </span>
          <span className={`tag ${VERIFY_TAG[c.verification.status]}`} title={`Verified ${c.verification.date}`} data-testid="verification-tag">
            {VERIFY_GLYPH[c.verification.status]} {c.verification.label}
          </span>
        </div>
      </div>
      <dl className="kv">
        <dt>Installed</dt>
        <dd>
          {c.kind === 'built-in'
            ? 'Built into MIDAS'
            : c.installed
              ? `Yes${c.version ? ` · ${c.version}` : ''}`
              : 'Not detected on this machine'}
        </dd>
        {c.models && (
          <>
            <dt>Models</dt>
            <dd>
              {c.models.length
                ? c.models.map((m) => `${m.name}${m.parameterSize ? ` (${m.parameterSize})` : ''}`).join(', ')
                : 'None installed (MIDAS never downloads models)'}
            </dd>
          </>
        )}
        <dt>Execution</dt>
        <dd>{c.directExecutionReason}</dd>
        <dt>Billing</dt>
        <dd>{c.billing}</dd>
        <dt>Privacy</dt>
        <dd>{c.privacy}</dd>
        <dt>Verification</dt>
        <dd>
          <strong>{c.verification.label}</strong> <span className="faint">· {c.verification.date}</span>
          <div className="muted" style={{ fontSize: 12.5, marginTop: 2 }}>
            {c.verification.evidence}
          </div>
        </dd>
        {c.detail && (
          <>
            <dt>Status detail</dt>
            <dd>{c.detail}</dd>
          </>
        )}
        {c.configFiles.length > 0 && (
          <>
            <dt>Project config</dt>
            <dd className="stack" style={{ gap: 2 }}>
              {c.configFiles.map((f) => (
                <span key={f.path} className="mono">
                  {f.present ? '✓' : '✗'} {f.path}
                </span>
              ))}
            </dd>
          </>
        )}
        {c.workflows.length > 0 && (
          <>
            <dt>Workflows</dt>
            <dd className="row wrap" style={{ gap: 6 }}>
              {c.workflows.map((w) => (
                <span key={w} className="tag wf-tag">
                  {w}
                </span>
              ))}
            </dd>
          </>
        )}
      </dl>
      {c.commands.length > 0 && (
        <div className="stack" style={{ gap: 10 }}>
          {c.commands.map((cmd) => (
            <CommandLine key={cmd.label + cmd.command} label={cmd.label} command={cmd.command} />
          ))}
        </div>
      )}
    </div>
  );
}

function StageTimeline({ stages, running }: { stages: Stage[]; running: boolean }) {
  if (!stages.length && !running) return null;
  return (
    <ol className="timeline" aria-label="Observed work stages">
      {stages.map((s) => (
        <li key={`${s.at}-${s.stage}-${s.name ?? ''}-${s.ms}`}>
          <span className={`g ${s.ok ? 'pos' : 'neg'}`}>
            {s.ok ? '✓' : '✗'}
            <span className="sr-only">{s.ok ? ' succeeded' : ' failed'}</span>
          </span>
          <span>
            <strong style={{ fontWeight: 500 }}>
              {s.stage === 'tool'
                ? 'Tool'
                : s.stage === 'model'
                  ? 'Model'
                  : s.stage === 'validate'
                    ? 'Validate'
                    : s.stage === 'proposals'
                      ? 'Proposals'
                      : 'Compose'}
            </strong>
            {s.name && (
              <span className="mono" style={{ marginLeft: 6, color: 'var(--cyan)' }}>
                {s.name}
              </span>
            )}
            {s.detail && <span className="faint"> — {s.detail}</span>}
          </span>
          <span className="num faint">{s.ms} ms</span>
        </li>
      ))}
      {running && (
        <li>
          <span className="g goldtext">…</span>
          <span className="muted">Waiting for the next observable stage</span>
          <span />
        </li>
      )}
    </ol>
  );
}

function ReportView({ r, onCancel }: { r: ReportRecord; onCancel?: () => void }) {
  const [cls, label] = STATUS_TAG[r.status];
  const rep = r.report;
  return (
    <article className="stack" style={{ gap: 16 }} data-testid="ai-report" aria-live="polite">
      <div className="row wrap" style={{ gap: 6 }}>
        <span className={`tag ${cls}`}>{label}</span>
        <span className="tag">
          {r.provider === 'analyst' ? 'MIDAS Analyst · deterministic' : `Ollama · ${r.model ?? '?'}`}
        </span>
        <span className="tag">{r.taskLabel}</span>
        {r.durationMs !== null && (
          <span className="tag num">{(r.durationMs / 1000).toFixed(r.durationMs < 1000 ? 2 : 1)} s</span>
        )}
        {r.demo && (
          <span className="tag violet" title="Seeded with the fictional showcase">
            Demo report · synthetic
          </span>
        )}
        {r.status === 'running' && onCancel && (
          <button type="button" className="btn sm danger" onClick={onCancel}>
            Cancel
          </button>
        )}
      </div>
      {rep ? (
        <>
          <div>
            <h3 className="display" style={{ margin: '0 0 6px', fontSize: 26, fontWeight: 400 }}>
              {rep.title}
            </h3>
            <p style={{ margin: 0, color: 'var(--text-2)', maxWidth: '75ch' }}>{rep.summary}</p>
          </div>
          {rep.insufficientEvidence && (
            <div className="notice cyan">
              <span>i</span>
              <span>
                <strong>Insufficient evidence:</strong> {rep.insufficientEvidence}
              </span>
            </div>
          )}
          {rep.findings.length > 0 && (
            <div className="stack" style={{ gap: 12 }}>
              <span className="eyebrow">Findings</span>
              {rep.findings.map((f) => (
                <div key={f.claim} className={`finding sev-${f.severity}`}>
                  <div style={{ fontSize: 13.5 }}>
                    <span className="status-glyph" style={{ marginRight: 6 }}>
                      {SEVERITY[f.severity][0]} {SEVERITY[f.severity][1]}
                    </span>
                    {f.claim}
                  </div>
                  {f.evidence.length > 0 && (
                    <div className="row wrap" style={{ gap: 6, marginTop: 6 }}>
                      {f.evidence.map((e) => (
                        <span key={`${e.tool}-${e.detail}`} className="chip">
                          <span className="mono">{e.tool}</span>
                          <span>{e.detail}</span>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
          {rep.suggestions.length > 0 && (
            <div className="stack" style={{ gap: 6 }}>
              <span className="eyebrow">Suggestions</span>
              <ul style={{ margin: 0, paddingLeft: 18, color: 'var(--text-2)' }}>
                {rep.suggestions.map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ul>
            </div>
          )}
          {r.proposalIds.length > 0 && (
            <p className="hint">
              {r.proposalIds.length} pending proposal(s) were created — review them in the inbox below.
            </p>
          )}
          {r.rejectedSuggestions.length > 0 && (
            <p className="hint">
              {r.rejectedSuggestions.length} model suggestion(s) were discarded by validation:{' '}
              {r.rejectedSuggestions.map((x) => x.reason).join('; ')}
            </p>
          )}
          {r.grounding?.checked && (
            <p className="hint">
              Grounding check:{' '}
              {r.grounding.ungrounded.length === 0
                ? 'every number checked was found in the evidence.'
                : `numbers not found in evidence: ${r.grounding.ungrounded.join(', ')}`}
            </p>
          )}
          <p className="hint" style={{ margin: 0 }}>
            {rep.disclaimer}
          </p>
        </>
      ) : r.status !== 'running' ? (
        <div className="notice coral" role="alert">
          <span>!</span>
          <span>
            {r.error ?? 'No report was produced.'}
            {r.rawPreview && <span className="mono faint"> {r.rawPreview.slice(0, 200)}</span>}
          </span>
        </div>
      ) : null}
      <div>
        <span className="eyebrow" style={{ marginBottom: 8 }}>
          Observed stages
        </span>
        <div style={{ marginTop: 8 }}>
          <StageTimeline stages={r.stages} running={r.status === 'running'} />
        </div>
      </div>
    </article>
  );
}

export function CouncilPage() {
  const prov = useApi<{ controllers: Controller[]; settings: Settings }>('/api/ai/providers');
  const reports = useApi<{ reports: ReportRecord[] }>('/api/ai/reports');
  const proposals = useApi<{ proposals: Proposal[] }>('/api/ai/proposals');
  const today = useStore((s) => s.auth.today);
  const [seat, setSeat] = useState<Controller['id']>('analyst');
  const [task, setTask] = useState('monthly_report');
  const [provider, setProvider] = useState<'analyst' | 'ollama'>('analyst');
  const [month, setMonth] = useState('');
  const [entryId, setEntryId] = useState('');
  const [question, setQuestion] = useState('');
  const [model, setModel] = useState('');
  const [active, setActive] = useState<ReportRecord | null>(null);
  const [busy, setBusy] = useState(false);
  const [deciding, setDeciding] = useState<string | null>(null);
  const pollRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const controllers = prov.data?.controllers ?? [];
  const settings = prov.data?.settings ?? { ollamaEnabled: false, ollamaModel: null };
  const ollama = controllers.find((c) => c.id === 'ollama');
  const selected = controllers.find((c) => c.id === seat);
  const models = ollama?.models ?? [];

  useEffect(() => {
    if (!model && models.length)
      setModel(
        settings.ollamaModel && models.some((m) => m.name === settings.ollamaModel)
          ? settings.ollamaModel
          : models[0]!.name,
      );
  }, [models, model, settings.ollamaModel]);

  useEffect(
    () => () => {
      if (pollRef.current) clearTimeout(pollRef.current);
    },
    [],
  );

  useEffect(() => {
    if (!active && reports.data?.reports[0]) setActive(reports.data.reports[0]);
  }, [reports.data, active]);

  function poll(id: string) {
    pollRef.current = setTimeout(async () => {
      try {
        const r = await api.get<{ report: ReportRecord }>(`/api/ai/reports/${id}`);
        setActive(r.report);
        if (r.report.status === 'running') poll(id);
        else finish(r.report);
      } catch {
        poll(id);
      }
    }, 1500);
  }

  function finish(r: ReportRecord) {
    setBusy(false);
    reports.reload();
    proposals.reload();
    invalidate();
    toast({
      kind: r.status === 'completed' ? 'success' : 'error',
      title:
        r.status === 'completed' ? 'Report delivered to the Council' : `Report ${r.status.replace('_', ' ')}`,
      body: r.status === 'completed' ? (r.report?.title ?? r.taskLabel) : (r.error ?? undefined),
    });
  }

  async function run() {
    setBusy(true);
    const params: Record<string, string> = {};
    if (month) params.month = month;
    if (task === 'explain_entry' && entryId.trim()) params.entryId = entryId.trim();
    if (task === 'question' && question.trim()) params.question = question.trim();
    try {
      const r = await api.post<{ report: ReportRecord }>(
        '/api/ai/run',
        { provider, task, params, ...(provider === 'ollama' && model ? { model } : {}) },
        newRequestKey('ai'),
      );
      setActive(r.report);
      if (r.report.status === 'running') poll(r.report.id);
      else finish(r.report);
    } catch (e) {
      setBusy(false);
      toast({
        kind: 'error',
        title: 'Task not started',
        body: e instanceof ApiError ? e.message : 'Unexpected error',
      });
    }
  }

  async function cancel() {
    if (!active) return;
    try {
      const r = await api.post<{ report: ReportRecord }>(`/api/ai/reports/${active.id}/cancel`, {});
      setActive(r.report);
    } catch (e) {
      toast({ kind: 'error', title: 'Could not cancel', body: (e as Error).message });
    }
  }

  async function setOllama(patch: Partial<Settings>) {
    try {
      await api.put('/api/ai/settings', patch);
      prov.reload();
    } catch (e) {
      toast({ kind: 'error', title: 'Settings not saved', body: (e as Error).message });
    }
  }

  async function decide(p: Proposal, decision: 'approve' | 'reject') {
    setDeciding(p.id);
    try {
      const r = await api.post<{ proposal: Proposal; entry: { id: string; seq: number } | null }>(
        `/api/ai/proposals/${p.id}/decide`,
        { decision },
      );
      if (r.proposal.status === 'failed') {
        toast({
          kind: 'error',
          title: 'Proposal failed validation',
          body: String(r.proposal.result?.error ?? 'Nothing was changed.'),
        });
      } else {
        toast({
          kind: 'success',
          title: decision === 'approve' ? 'Proposal approved and applied' : 'Proposal rejected',
          body: decision === 'approve' ? r.proposal.preview : 'Nothing was changed.',
          action: r.entry ? { label: 'View journal entry', run: () => openEntry(r.entry!.id) } : undefined,
        });
      }
      proposals.reload();
      invalidate();
    } catch (e) {
      toast({
        kind: 'error',
        title: 'Decision not recorded',
        body: e instanceof ApiError ? e.message : 'Unexpected error',
      });
    } finally {
      setDeciding(null);
    }
  }

  const pending = (proposals.data?.proposals ?? []).filter((p) => p.status === 'pending');
  const decided = (proposals.data?.proposals ?? []).filter((p) => p.status !== 'pending').slice(0, 8);
  const ollamaBlocked =
    provider === 'ollama' && (!settings.ollamaEnabled || !ollama?.available || models.length === 0);
  const mcpClients = controllers.filter((c) => c.kind === 'mcp-client');

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <span className="eyebrow">District · AI Council</span>
          <h1 className="page-title" style={{ marginTop: 10 }}>
            The <em>Council</em> chamber
          </h1>
          <p className="page-sub">
            Analysts that read your ledger through bounded, deterministic tools. They explain and propose —
            they never post, edit or delete anything on their own. Educational analysis, not financial advice.
          </p>
        </div>
      </div>

      <section className="chamber" aria-label="Council members">
        <fieldset className="seats" style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
          <legend className="sr-only">Choose a council member</legend>
          {(controllers.length ? controllers : []).map((c) => (
            <button
              key={c.id}
              type="button"
              className="seat"
              aria-pressed={seat === c.id}
              onClick={() => setSeat(c.id)}
              data-testid={`seat-${c.id}`}
            >
              <Portrait id={c.id} online={c.available} />
              <span className="seat-name">{c.name}</span>
              <span className="seat-role">{c.kind === 'mcp-client' ? (c.installed ? '◆ CLI found · via MCP' : '○ not installed') : c.available ? '● available' : '○ unavailable'}</span>
              <span className="seat-verify">
                {VERIFY_GLYPH[c.verification.status]} {c.verification.label}
              </span>
            </button>
          ))}
          {!controllers.length && (
            <p className="faint">{prov.error ? prov.error.message : 'Gathering the council…'}</p>
          )}
        </fieldset>
      </section>

      {selected && (
        <section className="panel" style={{ marginTop: 16 }} aria-label={`${selected.name} details`}>
          <ControllerDetail c={selected} />
        </section>
      )}

      <div className="grid g3" style={{ marginTop: 16, alignItems: 'start' }}>
        <section className="panel bracket" aria-labelledby="run-h">
          <div className="panel-head">
            <span className="eyebrow" id="run-h">
              Commission a report
            </span>
          </div>
          <div className="stack" style={{ gap: 12 }}>
            <label className="field">
              <span>Task</span>
              <select
                className="input"
                value={task}
                onChange={(e) => setTask(e.target.value)}
                data-testid="ai-task"
              >
                {TASKS.map(([id, label]) => (
                  <option key={id} value={id}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Month (optional)</span>
              <input
                className="input"
                type="month"
                value={month}
                max={today.slice(0, 7)}
                onChange={(e) => setMonth(e.target.value)}
              />
            </label>
            {task === 'explain_entry' && (
              <label className="field">
                <span>Journal entry ID</span>
                <input
                  className="input mono"
                  value={entryId}
                  onChange={(e) => setEntryId(e.target.value)}
                  placeholder="je_…"
                />
              </label>
            )}
            {task === 'question' && (
              <label className="field">
                <span>Question</span>
                <textarea
                  className="input"
                  rows={3}
                  maxLength={500}
                  value={question}
                  onChange={(e) => setQuestion(e.target.value)}
                  placeholder="Where did most of my money go this month?"
                />
              </label>
            )}
            <div className="field">
              <span>Analyst</span>
              <fieldset className="seg" style={{ margin: 0, minWidth: 0 }}>
                <legend className="sr-only">Provider</legend>
                <button
                  type="button"
                  aria-pressed={provider === 'analyst'}
                  onClick={() => setProvider('analyst')}
                  data-testid="provider-analyst"
                >
                  MIDAS Analyst
                </button>
                <button
                  type="button"
                  aria-pressed={provider === 'ollama'}
                  onClick={() => setProvider('ollama')}
                  data-testid="provider-ollama"
                >
                  Local Ollama
                </button>
              </fieldset>
              <span className="hint">
                {provider === 'analyst'
                  ? 'Deterministic and model-free: every number comes straight from the ledger engine.'
                  : 'A local model writes the narrative; numbers still come from deterministic tools.'}
              </span>
            </div>
            {provider === 'ollama' && (
              <div className="stack" style={{ gap: 10 }}>
                <label className="check">
                  <input
                    type="checkbox"
                    checked={settings.ollamaEnabled}
                    onChange={(e) => setOllama({ ollamaEnabled: e.target.checked })}
                    data-testid="ollama-consent"
                  />
                  Allow local model analysis
                </label>
                <div className="notice cyan">
                  <span>i</span>
                  <span>
                    When enabled, summaries of this space's ledger are sent to the Ollama server on 127.0.0.1
                    only. Nothing leaves this computer, and MIDAS never falls back to a paid provider.
                  </span>
                </div>
                {models.length > 0 ? (
                  <label className="field">
                    <span>Model</span>
                    <select
                      className="input"
                      value={model}
                      onChange={(e) => {
                        setModel(e.target.value);
                        setOllama({ ollamaModel: e.target.value });
                      }}
                    >
                      {models.map((m) => (
                        <option key={m.name} value={m.name}>
                          {m.name}
                          {m.parameterSize ? ` · ${m.parameterSize}` : ''}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : (
                  <p className="hint">
                    {ollama?.available
                      ? 'No models installed. Install one yourself with "ollama pull".'
                      : 'Ollama is not reachable. Start it with "ollama serve".'}
                  </p>
                )}
              </div>
            )}
            <button
              type="button"
              className="btn primary"
              disabled={busy || ollamaBlocked}
              onClick={run}
              data-testid="ai-run"
            >
              {busy ? 'Researcher at work…' : 'Send a researcher'}
            </button>
            {ollamaBlocked && (
              <span className="hint">
                Local model analysis needs consent, a running Ollama and an installed model.
              </span>
            )}
          </div>
        </section>

        <section className="panel span2" aria-labelledby="report-h">
          <div className="panel-head">
            <span className="eyebrow" id="report-h">
              Report
            </span>
            {(reports.data?.reports.length ?? 0) > 0 && (
              <label className="row" style={{ gap: 6 }}>
                <span className="sr-only">Recent reports</span>
                <select
                  className="input"
                  style={{ height: 30, width: 'auto', maxWidth: 260, fontSize: 12.5 }}
                  value={active?.id ?? ''}
                  onChange={(e) =>
                    setActive(reports.data?.reports.find((r) => r.id === e.target.value) ?? null)
                  }
                >
                  {active && !reports.data?.reports.some((r) => r.id === active.id) && (
                    <option value={active.id}>{active.taskLabel} (current)</option>
                  )}
                  {reports.data?.reports.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.createdAt.slice(0, 16).replace('T', ' ')} · {r.taskLabel}
                      {r.demo ? ' (demo)' : ''}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
          {active ? (
            <ReportView r={active} onCancel={cancel} />
          ) : (
            <div className="empty">
              <div className="display">No reports yet</div>Commission a report to send the first researcher.
            </div>
          )}
        </section>
      </div>

      <section className="panel" style={{ marginTop: 16 }} aria-labelledby="inbox-h">
        <div className="panel-head">
          <span className="eyebrow" id="inbox-h">
            Proposals inbox · {pending.length} pending
          </span>
        </div>
        <p className="muted" style={{ marginTop: 0 }}>
          AI can only <strong>propose</strong>. Nothing changes until you approve, and an approved proposal is
          validated by the same ledger rules as any manual entry — if it no longer fits your books, it fails
          without writing anything.
        </p>
        {pending.length === 0 && <p className="faint">No proposals waiting.</p>}
        <div className="stack" style={{ gap: 10 }}>
          {pending.map((p) => (
            <div key={p.id} className="panel" style={{ padding: '12px 14px' }} data-testid="proposal">
              <div className="spread wrap" style={{ alignItems: 'flex-start', flexWrap: 'wrap' }}>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div className="row wrap" style={{ gap: 6, marginBottom: 6 }}>
                    <span className="tag gold">
                      {p.kind === 'post_entry'
                        ? 'New entry'
                        : p.kind === 'recategorize'
                          ? 'Re-categorise'
                          : 'Budget change'}
                    </span>
                    <span className="tag">from {p.origin}</span>
                    <span className="faint" style={{ fontSize: 11.5 }}>
                      {p.createdAt.slice(0, 16).replace('T', ' ')}
                    </span>
                  </div>
                  <div style={{ fontWeight: 500 }}>{p.preview}</div>
                  {p.rationale && (
                    <div className="muted" style={{ fontSize: 12.5, marginTop: 4 }}>
                      {p.rationale}
                    </div>
                  )}
                </div>
                <div className="row" style={{ gap: 6 }}>
                  <button
                    type="button"
                    className="btn sm primary"
                    disabled={deciding === p.id}
                    onClick={() => decide(p, 'approve')}
                    data-testid="proposal-approve"
                  >
                    Approve
                  </button>
                  <button
                    type="button"
                    className="btn sm"
                    disabled={deciding === p.id}
                    onClick={() => decide(p, 'reject')}
                    data-testid="proposal-reject"
                  >
                    Reject
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
        {decided.length > 0 && (
          <>
            <div className="divider" />
            <span className="eyebrow">Recently decided</span>
            <div className="table-wrap" style={{ marginTop: 8 }}>
              <table className="ledger">
                <thead>
                  <tr>
                    <th>Proposal</th>
                    <th>Origin</th>
                    <th>Status</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {decided.map((p) => {
                    const entry =
                      (p.result?.entryId as string | undefined) ??
                      (p.result?.correctedEntryId as string | undefined);
                    return (
                      <tr key={p.id}>
                        <td>{p.preview}</td>
                        <td className="faint">{p.origin}</td>
                        <td>
                          <span
                            className={`tag ${p.status === 'approved' ? 'mint' : p.status === 'failed' ? 'coral' : ''}`}
                          >
                            {p.status === 'approved'
                              ? '✓ approved'
                              : p.status === 'failed'
                                ? '✗ failed'
                                : '■ rejected'}
                          </span>
                        </td>
                        <td>
                          {entry && (
                            <button type="button" className="btn sm ghost" onClick={() => openEntry(entry)}>
                              Entry →
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>

      <section className="panel" style={{ marginTop: 16 }} aria-labelledby="mcp-h">
        <div className="panel-head">
          <span className="eyebrow" id="mcp-h">
            Use MIDAS from your coding agents (MCP)
          </span>
        </div>
        <p className="muted" style={{ marginTop: 0 }}>
          This repository ships project-level MCP configuration so Claude Code, Codex and OpenCode can call
          the same bounded MIDAS tools — read-only analysis plus proposal tools whose output lands in the
          inbox above. MIDAS does not launch these assistants from the browser: they run on your subscription
          or provider accounts, whose usage limits and billing MIDAS cannot see. Start them yourself from the
          repository root.
        </p>
        <div className="grid g3">
          {mcpClients.map((c) => (
            <div key={c.id} className="stack" style={{ gap: 10 }}>
              <div className="row" style={{ gap: 8 }}>
                <strong>{c.name}</strong>
                <span className={`tag ${c.installed ? 'mint' : ''}`}>
                  {c.installed ? `installed${c.version ? ` · ${c.version}` : ''}` : 'not detected'}
                </span>
              </div>
              {c.commands.slice(0, 3).map((cmd) => (
                <CommandLine key={cmd.label + cmd.command} label={cmd.label} command={cmd.command} />
              ))}
              <span className="hint">{c.billing}</span>
            </div>
          ))}
        </div>
        <p className="hint" style={{ marginBottom: 0 }}>
          Claude Code slash commands: <span className="mono">/midas-analyze</span>,{' '}
          <span className="mono">/midas-budget-review</span>, <span className="mono">/midas-scenario</span>,{' '}
          <span className="mono">/midas-report</span>. See docs/AI_INTEGRATIONS.md.
        </p>
      </section>
    </div>
  );
}
