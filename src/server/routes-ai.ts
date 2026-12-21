/** AI Council routes — wired once the AI layer lands. */
import type { Hono } from 'hono';
import type { AppEnv } from './http.ts';
import type { SystemStore } from './system.ts';

export function registerAiRoutes(_app: Hono<AppEnv>, _ctx: { today: () => string; system: SystemStore }) {}
