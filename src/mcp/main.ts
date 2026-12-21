/**
 * MIDAS MCP server (stdio). Exposes the bounded finance tools to Claude Code, Codex, OpenCode or
 * any MCP client. There are NO filesystem, shell or network tools. Read tools never write; the
 * three propose_* tools only create pending proposals that the owner approves in the MIDAS UI.
 *
 *   MIDAS_DATA_DIR  data directory (default ~/.midas)
 *   MIDAS_SPACE     space id to expose (default "showcase" — fictional demo data)
 *
 * stdout is reserved for the MCP protocol; all logging goes to stderr.
 */
import { homedir } from 'node:os';
import { join } from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { TOOLS, type ToolDef } from '../ai/tools.ts';
import { todayIn } from '../core/dates.ts';
import { ensureShowcase } from '../server/app.ts';
import { SHOWCASE_ID, SystemStore } from '../server/system.ts';

const log = (...a: unknown[]) => console.error('[midas-mcp]', ...a);

const dataDir = process.env.MIDAS_DATA_DIR || join(homedir(), '.midas');
const spaceId = process.env.MIDAS_SPACE || SHOWCASE_ID;
const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

const system = new SystemStore(dataDir);
if (spaceId === SHOWCASE_ID) ensureShowcase(system, todayIn(tz));
const info = system.spaceInfo(spaceId);
if (!info) {
  log(`Space "${spaceId}" does not exist in ${dataDir}. Available: ${system.spaces().map((s) => s.id).join(', ')}`);
  process.exit(2);
}
const space = system.openSpace(spaceId);

const server = new McpServer(
  { name: 'midas', version: '0.9.0' },
  {
    instructions:
      `MIDAS finance tools for the space "${info.name}" (${info.kind}${info.kind === 'showcase' ? ' — fictional demo data' : ''}). ` +
      'All figures are computed exactly by the MIDAS ledger; quote them rather than recomputing. Amounts appear as {minor, text}. ' +
      'You cannot post, edit or delete anything: propose_* tools create PENDING proposals the owner must approve in the MIDAS UI. ' +
      'Analysis is educational, not financial advice.',
  },
);

function originFromClient(): string {
  const c = server.server.getClientVersion();
  return `mcp:${(c?.name ?? 'client').replace(/[^\w.-]/g, '').slice(0, 40) || 'client'}`;
}

for (const tool of TOOLS as readonly ToolDef[]) {
  server.registerTool(
    tool.name,
    {
      title: tool.title,
      description: `${tool.description}${tool.readOnly ? '' : ' (Creates a pending proposal only — requires owner approval.)'}`,
      inputSchema: tool.input as z.ZodObject,
      annotations: { readOnlyHint: tool.readOnly, destructiveHint: false, idempotentHint: tool.readOnly, openWorldHint: false },
    },
    async (args: unknown) => {
      try {
        const input = tool.input.parse(args ?? {});
        const out = tool.run({ space, today: todayIn(tz), origin: originFromClient(), actor: 'mcp', emitEvents: true }, input);
        return { content: [{ type: 'text' as const, text: JSON.stringify(out, null, 1) }] };
      } catch (e) {
        const msg = e instanceof z.ZodError ? e.issues.map((i) => `${i.path.join('.') || 'input'}: ${i.message}`).join('; ') : (e as Error).message;
        return { isError: true, content: [{ type: 'text' as const, text: `Error: ${msg}` }] };
      }
    },
  );
}

server.registerPrompt(
  'midas-monthly-review',
  { title: 'MIDAS monthly review', description: 'Review this month using MIDAS tools and cite tool outputs.' },
  () => ({
    messages: [
      {
        role: 'user',
        content: {
          type: 'text',
          text: 'Use get_snapshot, cashflow, budgets_status and goals_status. Summarise the month in under 200 words, cite which tool each number came from, flag anything over budget, and say clearly if evidence is insufficient. Do not give investment advice.',
        },
      },
    ],
  }),
);

const transport = new StdioServerTransport();
await server.connect(transport);
log(`ready — space "${info.name}" (${spaceId}), ${TOOLS.length} tools, data dir ${dataDir}`);

const shutdown = () => {
  try {
    system.close();
  } finally {
    process.exit(0);
  }
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
process.stdin.on('close', shutdown);
