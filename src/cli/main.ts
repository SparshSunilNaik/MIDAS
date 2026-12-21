/**
 * MIDAS command-line companion (read-only except `backup`, which writes a file you name).
 *   npm run midas -- spaces
 *   npm run midas -- verify [spaceId]
 *   npm run midas -- balances [spaceId]
 *   npm run midas -- backup [spaceId] [--out file.json] [--encrypt]
 *     --encrypt reads the passphrase from MIDAS_BACKUP_PASSPHRASE (≥ 10 chars) and writes an
 *     scrypt + AES-256-GCM encrypted backup instead of plaintext JSON.
 * Uses MIDAS_DATA_DIR (default ~/.midas). Safe to run while the server is running (SQLite WAL).
 */
import { existsSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { formatMoney } from '../core/money.ts';
import { backupFileName, createBackup, encryptBackup, serializeBackup } from '../db/backup.ts';
import { SystemStore } from '../server/system.ts';

// new files (databases, WAL/SHM, backups) are created owner-only: 0600 files, 0700 folders
if (process.platform !== 'win32') process.umask(0o077);

const dataDir = process.env.MIDAS_DATA_DIR || join(homedir(), '.midas');
const [cmd, ...rest] = process.argv.slice(2);
const flag = (name: string) => {
  const i = rest.indexOf(name);
  return i >= 0 ? rest[i + 1] : undefined;
};
const VALUE_FLAGS = new Set(['--out']);
const positional = rest.filter((a, i) => !a.startsWith('--') && !(i > 0 && VALUE_FLAGS.has(rest[i - 1]!)));

if (!cmd || cmd === 'help' || cmd === '--help') {
  console.log('Usage: npm run midas -- <spaces | verify [space] | balances [space] | backup [space] [--out file] [--encrypt]>');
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
      const encrypt = rest.includes('--encrypt');
      const out = flag('--out') ?? (encrypt ? backupFileName().replace(/\.json$/, '.encrypted.json') : backupFileName());
      if (existsSync(out)) throw new Error(`${out} already exists — choose another --out path`);
      const pass = process.env.MIDAS_BACKUP_PASSPHRASE ?? '';
      if (encrypt && pass.length < 10) throw new Error('Set MIDAS_BACKUP_PASSPHRASE (at least 10 characters) to write an encrypted backup');
      const b = createBackup(space);
      writeFileSync(out, encrypt ? JSON.stringify(encryptBackup(b, pass)) : serializeBackup(b), { flag: 'wx', mode: 0o600 });
      space.audit('user', 'backup.created', 'space', info.id, { via: 'cli', checksum: b.checksum, encrypted: encrypt });
      space.emit('backup.created', null, { description: `Backup created${encrypt ? ' (encrypted)' : ''}`, encrypted: encrypt });
      console.log(
        encrypt
          ? `Encrypted backup of "${info.name}" written to ${out}. Keep the passphrase safe — it cannot be recovered.`
          : `Backup of "${info.name}" written to ${out} (checksum ${b.checksum.slice(0, 12)}…). It is NOT encrypted and contains your financial records — keep it private, or use --encrypt.`,
      );
      break;
    }
    default:
      console.error(`Unknown command "${cmd}". Try: npm run midas -- help`);
      process.exitCode = 1;
  }
} catch (e) {
  console.error(`midas: ${(e as Error).message}`);
  process.exitCode = 1;
} finally {
  system.close();
}
