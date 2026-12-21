/**
 * Spawns the real MIDAS MCP server over stdio against a throwaway data dir (synthetic showcase)
 * and drives it with the official MCP SDK client. No AI model is involved.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SystemStore } from '../../src/server/system.ts';

const root = resolve(import.meta.dirname, '../..');
let dir: string;
let client: Client;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'midas-mcp-'));
  client = new Client({ name: 'midas-test', version: '1.0.0' });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [join(root, 'src/mcp/main.ts')],
      cwd: root,
      env: { ...(process.env as Record<string, string>), MIDAS_DATA_DIR: dir, MIDAS_SPACE: 'showcase' },
      stderr: 'pipe',
    }),
  );
}, 30_000);

afterAll(async () => {
  await client?.close();
  rmSync(dir, { recursive: true, force: true });
});

const text = (r: unknown) => JSON.parse(((r as { content: { text: string }[] }).content[0]!.text)) as Record<string, unknown>;

describe('MCP server', () => {
  it('lists bounded tools with read-only hints and no shell/file tools', async () => {
    const { tools } = await client.listTools();
    const names = tools.map((t) => t.name);
    expect(names).toContain('get_snapshot');
    expect(names).toContain('propose_transaction');
    expect(names.some((n) => /shell|exec|file|write_file|bash/.test(n))).toBe(false);
    expect(tools.find((t) => t.name === 'get_snapshot')!.annotations?.readOnlyHint).toBe(true);
    expect(tools.find((t) => t.name === 'propose_transaction')!.annotations?.readOnlyHint).toBe(false);
  });

  it('answers read tools from the showcase ledger', async () => {
    const s = text(await client.callTool({ name: 'get_snapshot', arguments: {} }));
    expect(s.currency).toBe('INR');
    expect((s.netWorth as { minor: number }).minor).toEqual(expect.any(Number));
    const bad = await client.callTool({ name: 'cashflow', arguments: { fromMonth: '1999-01', toMonth: '2026-12' } });
    expect(bad.isError).toBe(true);
  });

  it('propose_transaction creates a pending proposal and leaves the ledger unchanged', async () => {
    const accounts = text(await client.callTool({ name: 'list_accounts', arguments: {} })).accounts as { id: string; name: string }[];
    const bank = accounts.find((a) => a.name === 'Meridian Current')!;
    const dining = accounts.find((a) => a.name === 'Dining')!;
    const before = text(await client.callTool({ name: 'search_entries', arguments: { limit: 1 } })).total;
    const out = text(
      await client.callTool({
        name: 'propose_transaction',
        arguments: { operation: { type: 'expense', date: '2026-12-01', description: 'MCP proposed coffee', amount: '180.00', accountId: bank.id, categoryId: dining.id } },
      }),
    );
    expect(out.status).toBe('pending');
    const after = text(await client.callTool({ name: 'search_entries', arguments: { limit: 1 } })).total;
    expect(after).toBe(before);
    // verify persistence + origin from the database itself
    const sys = new SystemStore(dir);
    const space = sys.openSpace('showcase');
    const row = space.db.prepare('SELECT origin, status FROM ai_proposals WHERE id = ?').get(out.proposalId as string) as { origin: string; status: string };
    expect(row).toEqual({ origin: 'mcp:midas-test', status: 'pending' });
    sys.close();
  });
});
