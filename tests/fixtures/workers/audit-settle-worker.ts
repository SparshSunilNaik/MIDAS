/** Worker for the audit's concurrent recurring-settle test (synthetic temp databases only). */
import { parentPort, workerData } from 'node:worker_threads';
import { openSpace } from '../../../src/db/index.ts';
import { settleOccurrence } from '../../../src/db/planning.ts';

const { path, id, date } = workerData as { path: string; id: string; date: string };
const space = openSpace(path);
const r = settleOccurrence(space, id, date, 'post');
space.close();
parentPort!.postMessage(r.entryId);
