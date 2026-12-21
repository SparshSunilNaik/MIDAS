/**
 * Public-repository safety audit. Scans every tracked (and staged) file for secrets,
 * private data patterns and forbidden artefacts. Exit code 1 on any finding.
 *   npm run audit:repo
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';

const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8' }).split('\n').filter(Boolean);

const FORBIDDEN_FILES = [/\.db$/, /\.sqlite3?$/, /-wal$/, /-shm$/, /(^|\/)\.env(\.|$)(?!example)/, /\.pem$/, /\.key$/, /midas-backup-.*\.json$/, /midas-export-/, /(^|\/)\.midas-data\//];
const PATTERNS: [string, RegExp][] = [
  ['Anthropic key', /sk-ant-[A-Za-z0-9_-]{20,}/],
  ['OpenAI key', /sk-(proj-)?[A-Za-z0-9]{32,}/],
  ['GitHub token', /gh[pousr]_[A-Za-z0-9]{30,}/],
  ['AWS key', /AKIA[0-9A-Z]{16}/],
  ['Google API key', /AIza[0-9A-Za-z_-]{35}/],
  ['Slack token', /xox[baprs]-[A-Za-z0-9-]{10,}/],
  ['Private key block', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['Bearer token', /Bearer\s+[A-Za-z0-9._-]{30,}/],
  ['Card-like number', /\b(?:4\d{3}|5[1-5]\d{2}|6011|3[47]\d{2})[ -]?\d{4}[ -]?\d{4}[ -]?\d{4}\b/],
  ['IBAN-like', /\b[A-Z]{2}\d{2}[A-Z0-9]{11,30}\b(?=.*IBAN)/i],
  ['Indian PAN', /\b[A-Z]{5}\d{4}[A-Z]\b/],
  ['Aadhaar-like', /\b\d{4}\s\d{4}\s\d{4}\b/],
  ['Home path', /\/Users\/[a-z][a-z0-9_-]+\/|C:\\\\Users\\\\[A-Za-z][A-Za-z0-9_-]{2,}/],
];
const SKIP_CONTENT = [/^package-lock\.json$/, /\.(png|jpg|jpeg|gif|webp|woff2?|ico)$/];

const findings: string[] = [];
for (const f of files) {
  if (FORBIDDEN_FILES.some((r) => r.test(f))) findings.push(`${f}: forbidden file type for a public repo`);
  if (SKIP_CONTENT.some((r) => r.test(f))) continue;
  let text: string;
  try {
    if (statSync(f).size > 5_000_000) {
      findings.push(`${f}: unusually large file`);
      continue;
    }
    text = readFileSync(f, 'utf8');
  } catch {
    continue;
  }
  for (const [name, re] of PATTERNS) {
    if (f === 'scripts/audit-repo.ts') continue;
    const m = re.exec(text);
    if (m) findings.push(`${f}: possible ${name}: "${m[0].slice(0, 24)}…"`);
  }
}
if (findings.length) {
  console.error(`Repository audit FAILED (${findings.length}):`);
  for (const x of findings) console.error('  ✗ ' + x);
  process.exit(1);
}
console.log(`Repository audit passed: ${files.length} files scanned, no secrets or private data patterns found.`);
