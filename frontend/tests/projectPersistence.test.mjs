import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendProjectTracks, createProjectPersistence } from '../src/components/audiostudio/utils/projectPersistence.js';

test('project saves capture separate snapshots and flush pending edits before export', async () => {
  const writes = [];
  const queue = createProjectPersistence({ save: async (id, tracks) => writes.push({ id, tracks }), delay: 60_000 });
  const tracks = [{ id: 'voice', volume: .2 }];
  queue.schedule('A', tracks);
  tracks[0].volume = .9;
  queue.schedule('B', [{ id: 'other', volume: .4 }]);
  await queue.flush('A');
  writes.push({ export: 'A' });
  await queue.flushAll();
  assert.deepEqual(writes, [
    { id: 'A', tracks: [{ id: 'voice', volume: .2 }] },
    { export: 'A' },
    { id: 'B', tracks: [{ id: 'other', volume: .4 }] },
  ]);
});

test('an in-flight autosave completes before a newer manual save starts', async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const writes = [];
  const queue = createProjectPersistence({ save: async (_id, tracks) => {
    writes.push(tracks[0].volume);
    if (writes.length === 1) await gate;
  }, delay: 60_000 });
  queue.schedule('A', [{ id: 'v', volume: .1 }]);
  const first = queue.flush('A');
  await Promise.resolve();
  await Promise.resolve();
  const second = queue.saveNow('A', [{ id: 'v', volume: .8 }]);
  await Promise.resolve();
  assert.deepEqual(writes, [.1]);
  release();
  await Promise.all([first, second]);
  assert.deepEqual(writes, [.1, .8]);
});

test('failed saves are reported, block export, and can be retried', async () => {
  let fail = true;
  let reports = 0;
  const writes = [];
  const queue = createProjectPersistence({ save: async (_id, tracks) => {
    if (fail) throw new Error('disk unavailable');
    writes.push(tracks);
  }, onError: () => reports++, delay: 60_000 });
  queue.schedule('A', [{ id: 'v', volume: .7 }]);
  await assert.rejects(queue.flush('A'), /disk unavailable/);
  assert.equal(reports, 1);
  fail = false;
  await queue.flush('A');
  assert.deepEqual(writes, [[{ id: 'v', volume: .7 }]]);
});

test('late separation/import results cannot replace another project or newer edits', () => {
  const edited = { id: 'A', tracks: [{ id: 'voice', muted: true, cuts: [{ start: 2, end: 3 }] }] };
  const result = [{ id: 'stem', volume: 1 }];
  assert.equal(appendProjectTracks({ id: 'B', tracks: [{ id: 'b' }] }, 'A', result), null);
  const merged = appendProjectTracks(edited, 'A', result);
  assert.deepEqual(merged, [...edited.tracks, ...result]);
  assert.deepEqual(edited.tracks, [{ id: 'voice', muted: true, cuts: [{ start: 2, end: 3 }] }]);
  assert.deepEqual(appendProjectTracks({ id: 'A', tracks: merged }, 'A', result), merged);
});
