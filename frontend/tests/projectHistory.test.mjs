import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { transformSync } from 'esbuild';

const compiled = transformSync(fs.readFileSync(new URL('../src/components/audiostudio/hooks/useProjectHistory.js', import.meta.url), 'utf8'), { format: 'cjs' }).code;
function setup() {
  const applied = [];
  const clock = { now: 0 };
  const module = { exports: {} };
  vm.runInNewContext(compiled, { module, exports: module.exports, Date: { now: () => clock.now },
    require: () => ({ useState: (value) => [value, () => {}], useRef: (value) => ({ current: value }), useCallback: (fn) => fn, useEffect: () => {} }),
  });
  const history = module.exports.useProjectHistory({ onApplyHistory: (tracks) => applied.push(tracks) });
  history.resetHistory([{ id: 'a', name: 'A', volume: 1 }]);
  return { history, applied, clock };
}

test('one slider drag is one undo step, separate drags and tracks are not merged', () => {
  const { history, applied, clock } = setup();
  const volume = (value, key = 'volume:a') => history.pushHistory([{ id: 'a', name: 'A', volume: value }], key);
  for (const value of [.9, .8, .7, .6]) { clock.now += 100; volume(value); }
  clock.now += 5000;
  volume(.5);
  clock.now += 100;
  volume(.4, 'volume:b');
  history.handleUndo(); history.handleUndo(); history.handleUndo(); history.handleUndo();
  assert.deepEqual(applied.map(([track]) => track.volume), [.5, .6, 1]);
});

test('normalizing is a step even though peaks are ignored, and history length is bounded', () => {
  const { history, applied } = setup();
  history.pushHistory([{ id: 'a', name: 'A', volume: 1, peaks: { min: [1] } }]);
  history.handleUndo();
  assert.equal(applied.length, 0, 'peaks alone are not an edit');
  history.pushHistory([{ id: 'a', name: 'A', volume: 1, audio_url: '/normalized.wav', audio_version: 'peak' }]);
  history.handleUndo();
  assert.equal(applied[0][0].audio_version, undefined);
  for (let i = 0; i < 500; i += 1) history.pushHistory([{ id: 'a', name: 'A', volume: i / 1000 }]);
  applied.length = 0;
  for (let i = 0; i < 500; i += 1) history.handleUndo();
  assert.equal(applied.length, 199);
});
