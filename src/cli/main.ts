/**
 * MIDAS command-line companion (read-only except `backup`, which writes a file you name).
 *   npm run midas -- spaces
 *   npm run midas -- verify [spaceId]
 *   npm run midas -- balances [spaceId]
 *   npm run midas -- backup [spaceId] [--out file.json]
 * Uses MIDAS_DATA_DIR (default ~/.midas). Safe to run while the server is running (SQLite WAL).
 */
import { existsSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { formatMoney } from '../core/money.ts';
import { backupFileName, createBackup, serializeBackup } from '../db/backup.ts';
import { SystemStore } from '../server/system.ts';

const dataDir = process.env.MIDAS_DATA_DIR || join(homedir(), '.midas');
const [cmd, ...rest] = process.argv.slice(2);
const flag = (name: string) => {
  const i = rest.indexOf(name);
  return i >= 0 ? rest[i + 1] : undefined;
};
const positional = rest.filter((a, i) => !a.startsWith('--') && !(i > 0 && rest[i - 1]!.startsWith('--')));

if (!cmd || cmd === 'help' || cmd === '--help') {
  console.log('Usage: npm run midas -- <spaces | verify [space] | balances [space] | backup [space] [--out file]>');
  process.exit(0);
}
if (!existsSync(join(dataDir, 'system.db'))) {
  console.error(`No MIDAS data found at ${dataDir}. Start MIDAS once with "npm start" (or set MIDAS_DATA_DIR).`);
  process.exit(1);
}
const system = new SystemStore(dataDir);
const pick = () => {
  const id = positional[0] ?? system.setting('last_space') ?? 'showcase';
  const info = system.spaceInfo(id);
  if (!info) {
    console.error(`Unknown space "${id}". Run: npm run midas -- spaces`);
    process.exit(1);
  }
  return { info, space: system.openSpace(id) };
};

try {
  switch (cmd) {
    case 'spaces':
      for (const s of system.spaces()) console.log(`${s.id.padEnd(34)} ${s.kind.padEnd(9)} ${s.baseCurrency}  ${s.name}`);
      break;
    case 'verify': {
      const { info, space } = pick();
      const r = space.verifyIntegrity();
      const n = space.listEntries({ limit: 1 }).total;
      console.log(r.ok ? `✓ ${info.name}: ${n} entries, every entry balances, no mixed currencies.` : `✗ ${info.name}: ${r.problems.join('; ')}`);
      process.exitCode = r.ok ? 0 : 2;
      break;
    }
    case 'balances': {
      const { info, space } = pick();
      const bal = space.balances();
      console.log(`${info.name} (${info.kind})`);
      for (const a of space.accounts(false)) if (a.type === 'asset' || a.type === 'liability') console.log(`  ${a.type.padEnd(9)} ${a.name.padEnd(28)} ${formatMoney(bal.get(a.id) ?? 0, a.currency).padStart(18)}`);
      break;
    }
    case 'backup': {
      const { info, space } = pick();
      const out = flag('--out') ?? backupFileName();
      if (existsSync(out)) throw new Error(`${out} already exists — choose another --out path`);
      const b = createBackup(space);
      writeFileSync(out, serializeBackup(b), { flag: 'wx', mode: 0o600 });
      space.audit('user', 'backup.created', 'space', info.id, { via: 'cli', checksum: b.checksum });
      console.log(`Backup of "${info.name}" written to ${out} (checksum ${b.checksum.slice(0, 12)}…). It contains your financial records — keep it private.`);
      break;
    }
    default:
      console.error(`Unknown command "${cmd}". Try: npm run midas -- help`);
      process.exitCode = 1;
  }
} finally {
  system.close();
}
