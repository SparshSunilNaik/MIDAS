/**
 * MCP space authorization: only the space named by MIDAS_SPACE is exposed, and private spaces are
 * refused unless the owner enabled MCP access for that space. Synthetic temp data only.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SystemStore } from '../../src/server/system.ts';

const root = resolve(import.meta.dirname, '../..');
let dir: string;
let personalId: string;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'midas-mcp-access-'));
  const system = new SystemStore(dir);
  personalId = system.registerSpace({ name: 'Private test space', kind: 'personal', baseCurrency: 'INR' }).id;
  system.openSpace(personalId).createAccount({ name: 'Bank', type: 'asset', subtype: 'bank' });
  system.close();
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const env = (space: string) => ({ ...(process.env as Record<string, string>), MIDAS_DATA_DIR: dir, MIDAS_SPACE: space });

async function connect(space: string) {
  const client = new Client({ name: 'midas-access-test', version: '1.0.0' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [join(root, 'src/mcp/main.ts')], cwd: root, env: env(space), stderr: 'pipe' }));
  return client;
}

const text = (r: unknown) => JSON.parse((r as { content: { text: string }[] }).content[0]!.text) as Record<string, unknown>;

describe('MCP space authorization', () => {
  it('refuses a private space until the owner enables MCP access', () => {
    const r = spawnSync(process.execPath, ['src/mcp/main.ts'], { cwd: root, env: env(personalId), input: '', encoding: 'utf8', timeout: 20_000 });
    expect(r.status).toBe(3);
    expect(r.stderr).toMatch(/MCP access for this space is off/);
  });

  it('refuses unknown spaces and path-like ids', () => {
    for (const id of ['does-not-exist', '../system', 'spaces/../../etc']) {
      const r = spawnSync(process.execPath, ['src/mcp/main.ts'], { cwd: root, env: env(id), input: '', encoding: 'utf8', timeout: 20_000 });
      expect(r.status, id).toBe(2);
    }
  });

  it('exposes exactly the enabled space and reports it via space_info', async () => {
    const system = new SystemStore(dir);
    system.setSetting(`mcp.allow.${personalId}`, '1');
    system.close();
    const client = await connect(personalId);
    try {
      const info = text(await client.callTool({ name: 'space_info', arguments: {} }));
      expect(info).toMatchObject({ id: personalId, kind: 'personal', showcase: false, otherSpacesAccessible: false });
      const accounts = text(await client.callTool({ name: 'list_accounts', arguments: {} })).accounts as { name: string }[];
      expect(accounts.map((a) => a.name)).toEqual(['Bank']);
    } finally {
      await client.close();
    }
  }, 30_000);

  it('the showcase is always available and labelled fictional', async () => {
    const client = await connect('showcase');
    try {
      const info = text(await client.callTool({ name: 'space_info', arguments: {} }));
      expect(info).toMatchObject({ kind: 'showcase', showcase: true });
    } finally {
      await client.close();
    }
  }, 30_000);
});
