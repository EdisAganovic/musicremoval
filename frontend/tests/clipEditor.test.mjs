import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { transformSync } from 'esbuild';
import * as edits from '../src/components/audiostudio/utils/clipEdits.js';
import { snapToGrid } from '../src/components/audiostudio/utils/audioMath.js';

const compiled = transformSync(fs.readFileSync(new URL('../src/components/audiostudio/hooks/useClipEditor.js', import.meta.url), 'utf8'), { format: 'cjs' }).code;
function setup() {
  let project = { id: 'A', tracks: [{ id: 'voice', cuts: [] }, { id: 'music', cuts: [] }] };
  let selection = { trackId: 'voice', start: 2, end: 4 };
  const state = [], refs = [], effects = [];
  let i = 0, r = 0, e = 0;
  const listeners = new Map(), commits = [], syncs = [];
  const time = { current: 0 };
  const module = { exports: {} };
  vm.runInNewContext(compiled, { module, exports: module.exports,
    window: { addEventListener: (key, fn) => listeners.set(key, fn), removeEventListener: key => listeners.delete(key) },
    require: name => name === 'react' ? {
      useState(initial) { const index = i++; if (!(index in state)) state[index] = initial;
        return [state[index], next => { state[index] = typeof next === 'function' ? next(state[index]) : next; }]; },
      useRef(initial) { const index = r++; return refs[index] ||= { current: initial }; },
      useEffect(fn, deps) { const index = e++; const old = effects[index];
        if (!old || deps.some((value, at) => value !== old[at])) { effects[index] = deps; fn(); } },
    } : name.includes('clipEdits') ? edits : { snapToGrid },
  });
  const setSelection = next => { selection = next; };
  return { commits, syncs, listeners, time,
    current: () => project,
    changeProject() { project = { ...project, id: 'B' }; },
    render() {
      i = r = e = 0;
      return module.exports.useClipEditor({ project, selection, setSelection, buffers: { current: {} }, currentTimeRef: time,
        updateTracks: tracks => { commits.push(tracks); project = { ...project, tracks }; }, sync: tracks => syncs.push(tracks),
        setProject: next => { project = typeof next === 'function' ? next(project) : next; }, snapGrid: 0, getDuration: () => 10 });
    },
    dragEvent(x) { return { button: 0, clientX: x, stopPropagation() {}, preventDefault() {},
      currentTarget: { closest: () => ({ getBoundingClientRect: () => ({ left: 0, width: 100 }) }) } }; },
  };
}

test('group ripple delete shifts both tracks in one undo/save snapshot', () => {
  const app = setup();
  app.render().setSelectedTracks(['voice', 'music']);
  app.render().deleteRange('voice', 2, 4, true);
  assert.equal(app.commits.length, 1);
  for (const track of app.commits[0]) {
    assert.equal(track.timeline_duration, 8);
    assert.deepEqual(Array.from(track.clips, c => [c.start, c.source_start, c.duration]), [[0, 0, 2], [2, 4, 6]]);
  }
  assert.equal(app.syncs[0], app.commits[0]);
});

test('gap deletion at the end or across the whole track preserves timeline length', () => {
  for (const [start, end] of [[8, 10], [0, 10]]) {
    const app = setup();
    app.render().deleteRange('voice', start, end);
    assert.equal(app.commits[0][0].timeline_duration, 10);
  }
});

test('cut then paste to another track inserts source audio and keeps the source file available', () => {
  const app = setup();
  app.render().copy(true);
  assert.equal(app.commits[0][0].clips.length, 2);
  app.render().setFocusTrack('music');
  app.time.current = 5;
  app.render().paste();
  const pasted = app.commits[1][1].clips.find(c => c.source_track_id === 'voice');
  assert.deepEqual([pasted.start, pasted.source_start, pasted.duration], [5, 2, 2]);
  assert.equal(app.commits[1][1].clips.at(-1).start, 7);
  app.changeProject(); app.render();
  assert.equal(app.render().clipboard, null);
  assert.equal(app.render().canPaste, false);
});

test('group dragging and trimming share a bounded delta and commit once per gesture', () => {
  const app = setup();
  app.render().setSelectedTracks(['voice', 'music']);
  app.render().splitAt('voice', 4);
  const clip = app.current().tracks[0].clips[1];
  app.render().drag(app.dragEvent(40), 'voice', clip);
  app.listeners.get('mousemove')({ clientX: 50 });
  assert.equal(app.commits.length, 1);
  app.listeners.get('mouseup')();
  assert.equal(app.commits.length, 2);
  assert.equal(app.commits[1][0].clips[1].start, 5);
  assert.equal(app.commits[1][1].clips[1].start, 5);
  const moved = app.current().tracks[0].clips[1];
  app.render().drag(app.dragEvent(50), 'voice', moved, 'start');
  app.listeners.get('mousemove')({ clientX: 10 });
  app.listeners.get('mouseup')();
  for (const track of app.commits[2]) {
    assert.equal(track.clips[1].source_start, 0);
    assert.equal(track.clips[1].start, 1);
    assert.equal(track.clips[1].duration, 10);
  }
  assert.equal(app.listeners.size, 0);
});

test('fade switch controls new cut edges without modifying original media', () => {
  const app = setup();
  app.render().setAutoFade(false);
  app.render().splitAt('voice', 3);
  assert.equal(app.commits[0][0].clips[0].fade_out_ms, 0);
  assert.equal(app.commits[0][0].clips[1].fade_in_ms, 0);
});

test('group clipboard paste preserves source order and inserts the same time on both tracks', () => {
  const app = setup();
  app.render().setSelectedTracks(['voice', 'music']);
  app.render().copy();
  app.time.current = 6;
  app.render().paste();
  for (const track of app.commits[0]) {
    const pasted = track.clips.find(c => c.start === 6);
    assert.equal(pasted.source_track_id, track.id);
    assert.equal(pasted.source_start, 2);
    assert.equal(pasted.duration, 2);
    assert.equal(track.timeline_duration, 12);
  }
});

test('a click without real movement leaves tracks unchanged and commits nothing', () => {
  const app = setup();
  app.render().setSelectedTracks(['voice', 'music']);
  const before = app.current().tracks;
  const clip = app.render().selectedTracks && edits.trackClips(before[0], 10)[0];
  app.render().drag(app.dragEvent(40), 'voice', clip);
  app.listeners.get('mousemove')({ clientX: 40 });
  app.listeners.get('mouseup')();
  assert.equal(app.commits.length, 0);
  assert.equal(app.current().tracks, before);
});

test('clip selection can be cleared and silence removed from clip tracks', () => {
  const app = setup();
  app.render().splitAt('voice', 4);
  const clips = app.current().tracks[0].clips.map(c => ({ ...c, source_cuts: [{ id: 's', start: 1, end: 2 }] }));
  app.render().selectClip('voice', clips[0].id);
  assert.ok(app.render().selectedClip);
  app.render().clearClipSelection();
  assert.equal(app.render().selectedClip, null);
  app.current().tracks[0] = { ...app.current().tracks[0], clips };
  app.render().removeSilence('voice', clips[0].id, 's');
  assert.deepEqual(app.commits.at(-1)[0].clips.map(c => c.source_cuts.length), [0, 1]);
});
