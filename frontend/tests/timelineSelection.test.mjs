import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { transformSync } from 'esbuild';
import { snapToGrid } from '../src/components/audiostudio/utils/audioMath.js';

const compiled = transformSync(fs.readFileSync(new URL('../src/components/audiostudio/hooks/useTimelineSelection.js', import.meta.url), 'utf8'), { format: 'cjs' }).code;

function setup(activeTool = 'select') {
  let project = { id: 'project', tracks: [{ id: 'voice', cuts: [] }, { id: 'music', cuts: [] }] };
  const states = [];
  let index = 0;
  const listeners = new Map();
  const commits = [];
  const synced = [];
  const module = { exports: {} };
  vm.runInNewContext(compiled, {
    module, exports: module.exports,
    window: {
      addEventListener: (type, fn) => listeners.set(type, fn),
      removeEventListener: (type) => listeners.delete(type),
    },
    require: (name) => name === 'react' ? {
      useState(initial) {
        const i = index++;
        if (!(i in states)) states[i] = initial;
        return [states[i], (value) => { states[i] = typeof value === 'function' ? value(states[i]) : value; }];
      },
      useRef: (current) => ({ current }),
      useEffect: () => {},
      useCallback: (fn) => fn,
    } : { snapToGrid },
  });
  const seeks = [];
  return {
    commits, synced, listeners, seeks,
    render() {
      index = 0;
      return module.exports.useTimelineSelection({
        activeProject: project, activeTool, snapGrid: 0, getProjectDuration: () => 10,
        setActiveProject: (next) => { project = typeof next === 'function' ? next(project) : next; }, seekTo: (time) => seeks.push(time),
        updateProjectTracks: (tracks) => { commits.push(tracks); project = { ...project, tracks }; },
        syncWebAudioGains: (tracks) => synced.push(tracks), showNotification: () => {},
      });
    },
    event(x, button = 0) {
      return { button, clientX: x, target: { closest: () => null }, currentTarget: { getBoundingClientRect: () => ({ left: 0, width: 100 }) } };
    },
    resizeEvent() {
      return { button: 0, stopPropagation() {}, preventDefault() {},
        currentTarget: { closest: () => ({ getBoundingClientRect: () => ({ left: 0, width: 100 }) }) } };
    },
  };
}

test('Cut drag works in either direction and deletes only the chosen track', () => {
  for (const [from, to] of [[20, 60], [60, 20]]) {
    const app = setup('cut');
    app.render().handleTrackMouseDown(app.event(from), 'voice');
    app.listeners.get('mousemove')(app.event(to));
    app.listeners.get('mouseup')();
    const tracks = app.commits[0];
    const cut = tracks[0].cuts[0];
    assert.equal(cut.start, 2);
    assert.equal(cut.end, 6);
    assert.equal(cut.cut_type, 'delete');
    assert.equal(cut.fade_in_ms, 0);
    assert.equal(cut.fade_out_ms, 0);
    assert.equal(tracks[1].cuts.length, 0);
    assert.equal(app.synced[0], tracks);
    assert.equal(app.render().dragSelection, null);
    assert.equal(app.listeners.size, 0);
  }
});

test('Cut click seeks without deleting and right click does not start an edit', () => {
  const app = setup('cut');
  app.render().handleTrackMouseDown(app.event(40, 2), 'voice');
  assert.equal(app.listeners.size, 0);
  app.render().handleTrackMouseDown(app.event(40), 'voice');
  app.listeners.get('mouseup')();
  assert.equal(app.seeks[0], 4);
  assert.equal(app.commits.length, 0);
});

test('deletion clamps to the timeline, rejects invalid ranges and can be restored', () => {
  const app = setup();
  const hook = app.render();
  hook.applyDeleteCut('missing', 1, 2);
  hook.applyDeleteCut('voice', NaN, 2);
  hook.applyDeleteCut('voice', 1, 1.01);
  assert.equal(app.commits.length, 0);
  hook.applyDeleteCut('voice', 15, -2);
  const cut = app.commits[0][0].cuts[0];
  assert.equal(cut.start, 0);
  assert.equal(cut.end, 10);
  app.render().removeCut('voice', cut.id);
  assert.equal(app.commits[1][0].cuts.length, 0);
  assert.equal(app.render().selectedCut, null);
});

test('dragging either cut edge restores part of the audio in one history edit', () => {
  for (const [edge, x, start, end] of [['start', 40, 4, 6], ['end', 40, 2, 4]]) {
    const app = setup();
    app.render().applyDeleteCut('voice', 2, 6);
    const cutId = app.commits[0][0].cuts[0].id;
    app.render().handleCutResizeMouseDown(app.resizeEvent(), 'voice', cutId, edge);
    app.listeners.get('mousemove')(app.event(x));
    assert.equal(app.commits.length, 1, 'preview must not add history entries');
    app.listeners.get('mouseup')();
    const cut = app.commits[1][0].cuts[0];
    assert.equal(cut.start, start);
    assert.equal(cut.end, end);
    assert.equal(app.commits[1][1].cuts.length, 0);
    assert.equal(app.synced.at(-1), app.commits[1]);
    assert.equal(app.listeners.size, 0);
  }
});

test('closing the gap from either edge fully restores the original audio', () => {
  for (const [edge, x] of [['start', 80], ['end', 0]]) {
    const app = setup();
    app.render().applyDeleteCut('voice', 2, 6);
    const cutId = app.commits[0][0].cuts[0].id;
    app.render().handleCutResizeMouseDown(app.resizeEvent(), 'voice', cutId, edge);
    app.listeners.get('mousemove')(app.event(x));
    app.listeners.get('mouseup')();
    assert.equal(app.commits[1][0].cuts.length, 0);
    assert.equal(app.render().selectedCut, null);
  }
});

test('a collapsed gap can be expanded again before releasing the mouse', () => {
  const app = setup();
  app.render().applyDeleteCut('voice', 2, 6);
  const cutId = app.commits[0][0].cuts[0].id;
  app.render().handleCutResizeMouseDown(app.resizeEvent(), 'voice', cutId, 'start');
  app.listeners.get('mousemove')(app.event(80));
  app.listeners.get('mousemove')(app.event(30));
  app.listeners.get('mouseup')();
  assert.equal(app.commits[1][0].cuts[0].start, 3);
  assert.equal(app.commits[1][0].cuts[0].end, 6);
});
