/**
 * Status of the AI controllers MIDAS knows about. Detection is read-only: `--version` probes and
 * checks for project config files. MIDAS never launches Claude Code, Codex or OpenCode sessions
 * from the browser, because it cannot see or limit what those sessions bill.
 */
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { OllamaClient } from './ollama.ts';

export const PROJECT_ROOT = resolve(import.meta.dirname, '../..');

export type ControllerId = 'analyst' | 'ollama' | 'claude-code' | 'codex' | 'opencode';

export interface ControllerStatus {
  id: ControllerId;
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
}

function probe(cmd: string): { installed: boolean; version: string | null } {
  try {
    const r = spawnSync(cmd, ['--version'], { timeout: 3000, encoding: 'utf8', shell: process.platform === 'win32', env: { ...process.env, NO_COLOR: '1' } });
    if (r.error || r.status !== 0) return { installed: false, version: null };
    const line = `${r.stdout ?? ''}`.trim().split('\n').find((l) => /\d+\.\d+/.test(l)) ?? `${r.stdout}`.trim();
    return { installed: true, version: line.slice(0, 80) || null };
  } catch {
    return { installed: false, version: null };
  }
}

let cliCache: { at: number; value: Record<string, { installed: boolean; version: string | null }> } | null = null;
function cliStatus() {
  if (cliCache && Date.now() - cliCache.at < 60_000) return cliCache.value;
  const value = { claude: probe('claude'), codex: probe('codex'), opencode: probe('opencode') };
  cliCache = { at: Date.now(), value };
  return value;
}

const cfg = (...p: string[]) => ({ path: p.join('/'), present: existsSync(join(PROJECT_ROOT, ...p)) });

const NO_DIRECT =
  'MIDAS does not start this CLI from the browser: it cannot verify which account, plan or provider a session would bill, ' +
  'or enforce usage limits. Run it yourself in a terminal; it reaches MIDAS through the bounded MCP tools.';

export const READ_WORKFLOWS = ['Cash-flow explanation', 'Category summary', 'Unusual transactions', 'Budget review', 'Scenario comparison', 'Monthly report', 'Explain an entry'];

export async function controllerStatuses(opts: { ollamaEnabled: boolean; ollamaModel: string | null; ollama?: OllamaClient }): Promise<ControllerStatus[]> {
  const cli = cliStatus();
  let ollamaClient: OllamaClient | null = null;
  let ollamaErr: string | undefined;
  try {
    ollamaClient = opts.ollama ?? new OllamaClient();
  } catch (e) {
    ollamaErr = (e as Error).message;
  }
  const ol = ollamaClient ? await ollamaClient.status() : { reachable: false, version: null, base: 'n/a', models: [], error: ollamaErr };
  return [
    {
      id: 'analyst',
      name: 'MIDAS Analyst',
      role: 'Accountant',
      kind: 'built-in',
      installed: true,
      version: 'deterministic',
      available: true,
      directExecution: true,
      directExecutionReason: 'Runs inside MIDAS with no model: every statement is computed from the ledger.',
      billing: 'No AI provider involved — no cost.',
      configFiles: [],
      commands: [],
      workflows: [...READ_WORKFLOWS, 'Answer keyword questions', 'Propose budget adjustments (pending approval)'],
    },
    {
      id: 'ollama',
      name: 'Ollama (local model)',
      role: 'Strategist',
      kind: 'local-model',
      installed: ol.reachable,
      version: ol.version,
      available: ol.reachable && opts.ollamaEnabled && ol.models.some((m) => !/embed/i.test(m.name)),
      directExecution: opts.ollamaEnabled,
      directExecutionReason: opts.ollamaEnabled
        ? `Enabled. Requests go only to ${ol.base} (loopback); data never leaves this machine.`
        : 'Disabled until you enable it in Council settings. When enabled, MIDAS sends a bounded evidence extract to your local Ollama only.',
      billing: 'Local inference — no API charges. Uses this machine’s CPU/GPU and memory. MIDAS never downloads models.',
      configFiles: [],
      commands: [
        { label: 'Start Ollama', command: 'ollama serve' },
        { label: 'List installed models', command: 'ollama list' },
      ],
      workflows: [...READ_WORKFLOWS, 'Suggest budget / category changes (pending approval)'],
      models: ol.models.map((m) => ({ name: m.name, parameterSize: m.parameterSize })),
      detail: ol.reachable ? `Reachable at ${ol.base}${opts.ollamaModel ? `; selected model ${opts.ollamaModel}` : ''}` : `Not reachable: ${ol.error ?? 'unknown'}`,
    },
    {
      id: 'claude-code',
      name: 'Claude Code',
      role: 'Auditor',
      kind: 'mcp-client',
      installed: cli.claude.installed,
      version: cli.claude.version,
      available: cli.claude.installed && existsSync(join(PROJECT_ROOT, '.mcp.json')),
      directExecution: false,
      directExecutionReason: NO_DIRECT,
      billing: 'Uses your Claude subscription or API account and counts against that plan’s limits. Subscription access is not unrestricted API access.',
      configFiles: [cfg('.mcp.json'), cfg('.claude', 'commands', 'midas-analyze.md')],
      commands: [
        { label: 'Open Claude Code in this repo', command: 'claude' },
        { label: 'Analyse (inside Claude Code)', command: '/midas-analyze' },
        { label: 'Budget review', command: '/midas-budget-review' },
        { label: 'Scenario', command: '/midas-scenario rent +15% for 12 months' },
        { label: 'Report', command: '/midas-report' },
      ],
      workflows: ['All read tools via MCP', 'Proposals (pending approval)'],
    },
    {
      id: 'codex',
      name: 'OpenAI Codex CLI',
      role: 'Forecaster',
      kind: 'mcp-client',
      installed: cli.codex.installed,
      version: cli.codex.version,
      available: cli.codex.installed && existsSync(join(PROJECT_ROOT, '.codex', 'config.toml')),
      directExecution: false,
      directExecutionReason: NO_DIRECT,
      billing: 'Uses your ChatGPT plan or OpenAI API key, whichever Codex is logged in with. Not all Codex usage is included in every plan — check before use. MIDAS never injects API keys.',
      configFiles: [cfg('.codex', 'config.toml')],
      commands: [
        { label: 'Open Codex in this repo (trusted project)', command: 'codex' },
        { label: 'Without project config', command: 'codex -c \'mcp_servers.midas.command="node"\' -c \'mcp_servers.midas.args=["src/mcp/main.ts"]\'' },
      ],
      workflows: ['All read tools via MCP', 'Proposals (pending approval)'],
    },
    {
      id: 'opencode',
      name: 'OpenCode',
      role: 'Researcher',
      kind: 'mcp-client',
      installed: cli.opencode.installed,
      version: cli.opencode.version,
      available: cli.opencode.installed && existsSync(join(PROJECT_ROOT, 'opencode.json')),
      directExecution: false,
      directExecutionReason: NO_DIRECT,
      billing: 'Bills whichever provider you configured in OpenCode — never assume it is free. Pick an Ollama model in OpenCode for a no-cost local setup.',
      configFiles: [cfg('opencode.json'), cfg('.opencode', 'agent', 'midas.md')],
      commands: [
        { label: 'Open OpenCode in this repo, then pick the "midas" agent', command: 'opencode' },
        { label: 'One-shot with the MIDAS agent (bills your configured provider)', command: 'opencode run --agent midas "Review my budgets"' },
        { label: 'Check MCP connection', command: 'opencode mcp list' },
      ],
      workflows: ['Read tools via MCP (restricted midas agent: no shell, no file edits)', 'Proposals (pending approval)'],
    },
  ];
}
