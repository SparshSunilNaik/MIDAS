/** Passphrase-encrypted backups: scrypt + AES-256-GCM round trip and tamper resistance. Synthetic data only. */
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createBackup, decryptBackup, encryptBackup, isEncryptedBackup, restoreBackup, validateBackup } from '../../src/db/backup.ts';
import { openSpace } from '../../src/db/index.ts';
import type { Space } from '../../src/db/space.ts';
import { basicChart, tempSpace } from '../helpers/space.ts';

const PASS = 'correct horse battery staple';
let t: ReturnType<typeof tempSpace>;
let space: Space;
let out: string;

beforeEach(() => {
  t = tempSpace();
  space = t.space;
  const c = basicChart(space);
  space.postOperation({ type: 'opening', date: '2026-01-01', description: 'Open', amount: 1_234_567, accountId: c.bank.id, equityId: c.equity.id });
  space.postOperation({ type: 'expense', date: '2026-01-05', description: 'Synthetic lunch', amount: 45_050, accountId: c.bank.id, categoryId: c.food.id });
  out = mkdtempSync(join(tmpdir(), 'midas-enc-'));
});
afterEach(() => {
  t.cleanup();
  rmSync(out, { recursive: true, force: true });
});

describe('encrypted backups', () => {
  it('round-trips into a new space with identical balances', () => {
    const plain = createBackup(space);
    const enc = encryptBackup(plain, PASS);
    expect(isEncryptedBackup(enc)).toBe(true);
    const text = JSON.stringify(enc);
    expect(text).not.toContain('Synthetic lunch');
    expect(text).not.toContain('Bank');
    const decrypted = decryptBackup(JSON.parse(text), PASS);
    expect(validateBackup(decrypted).stats.entries).toBe(2);
    const target = join(out, 'restored.db');
    const r = restoreBackup(decrypted, target);
    expect(r.balancesVerified).toBe(true);
    const restored = openSpace(target);
    try {
      expect([...restored.balances().values()].sort()).toEqual([...space.balances().values()].sort());
    } finally {
      restored.close();
    }
  });

  it('a wrong passphrase gives a clear error and nothing is written', () => {
    const enc = encryptBackup(createBackup(space), PASS);
    expect(() => decryptBackup(enc, 'not the right passphrase')).toThrow(/passphrase is wrong or the file was modified/);
    expect(() => decryptBackup(enc, '')).toThrow(/encrypted/);
    expect(existsSync(join(out, 'restored.db'))).toBe(false);
  });

  it('detects tampering with ciphertext, tag or any authenticated header field', () => {
    const enc = encryptBackup(createBackup(space), PASS);
    const flip = (b64: string) => {
      const buf = Buffer.from(b64, 'base64');
      buf[Math.floor(buf.length / 2)]! ^= 0x01;
      return buf.toString('base64');
    };
    expect(() => decryptBackup({ ...enc, ciphertext: flip(enc.ciphertext) }, PASS)).toThrow(/wrong or the file was modified/);
    expect(() => decryptBackup({ ...enc, tag: flip(enc.tag) }, PASS)).toThrow(/wrong or the file was modified/);
    expect(() => decryptBackup({ ...enc, iv: flip(enc.iv) }, PASS)).toThrow(/wrong or the file was modified/);
    expect(() => decryptBackup({ ...enc, kdf: { ...enc.kdf, salt: flip(enc.kdf.salt) } }, PASS)).toThrow(/wrong or the file was modified/);
    expect(() => decryptBackup({ ...enc, kdf: { ...enc.kdf, N: 1024 } }, PASS)).toThrow(/Not a valid encrypted/);
    expect(() => decryptBackup({ ...enc, extra: 1 }, PASS)).toThrow(/Not a valid encrypted/);
  });

  it('uses a fresh salt and IV for every backup', () => {
    const b = createBackup(space);
    const a = encryptBackup(b, PASS);
    const c = encryptBackup(b, PASS);
    expect(a.kdf.salt).not.toBe(c.kdf.salt);
    expect(a.iv).not.toBe(c.iv);
    expect(a.ciphertext).not.toBe(c.ciphertext);
  });

  it('rejects short passphrases when encrypting', () => {
    expect(() => encryptBackup(createBackup(space), 'short')).toThrow(/at least 10/);
  });
});

describe('malicious backup keys', () => {
  it('rejects __proto__ / constructor / prototype keys', () => {
    const json = JSON.stringify(createBackup(space));
    const poisoned = JSON.parse(json.replace('"format":"midas-backup"', '"__proto__":{"polluted":true},"format":"midas-backup"'));
    expect(() => validateBackup(poisoned)).toThrow(/forbidden keys/);
    const deep = JSON.parse(json);
    deep.tables.accounts[0] = { ...deep.tables.accounts[0], constructor: 'x' };
    expect(() => validateBackup(deep)).toThrow(/forbidden keys/);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});
