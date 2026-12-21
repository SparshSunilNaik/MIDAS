import { parentPort, workerData } from 'node:worker_threads';
import { Space } from '../../src/db/space.ts';

const { path, bankId, foodId, key, n } = workerData as { path: string; bankId: string; foodId: string; key: string | null; n: number };
const space = new Space(path);
const results: string[] = [];
for (let i = 0; i < n; i++) {
  const r = space.postOperation(
    { type: 'expense', date: '2026-04-01', description: 'Concurrent coffee', amount: 15000, accountId: bankId, categoryId: foodId },
    { idempotencyKey: key ? key : null },
  );
  results.push(r.entry.id);
}
space.close();
parentPort!.postMessage(results);
