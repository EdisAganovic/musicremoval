// Exercise the actual Studio callbacks without mounting the waveform UI or a GPU.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { transformSync } from 'esbuild';
import * as persistence from '../src/components/audiostudio/utils/projectPersistence.js';

const source = fs.readFileSync(new URL('../src/components/AudioStudioTab.jsx', import.meta.url), 'utf8');
const compiled = transformSync(source, { loader: 'jsx', format: 'cjs' }).code;
const track = { id: 'voice', name: 'Voice', volume: 1, cuts: [] };

function setup({ post = async () => ({ data: {} }) } = {}) {
  const project = { id: 'A', tracks: [{ ...track }] };
  const calls = [];
  const states = [];
  let stateIndex = 0;
  let refIndex = 0;
  const noop = () => {};
  const refs = [];
  const react = {
    createElement: (type, props, ...children) => ({ type, props: { ...props, children } }),
    memo: (component) => component,
    useState(initial) {
      const i = stateIndex++;
      states[i] = i === 1 ? project : typeof initial === 'function' ? initial() : initial;
      return [states[i], (next) => { states[i] = typeof next === 'function' ? next(states[i]) : next; }];
    },
    useRef(initial) {
      const i = refIndex++;
      const ref = { current: i === 0 ? project : initial };
      refs[i] = ref;
      return ref;
    },
    useCallback: (fn) => fn,
    useMemo: (fn) => fn(),
    useEffect: noop,
    useLayoutEffect: noop,
  };
  const audio = {
    duration: 10, trackPeakData: { current: {} }, vuLevelsRef: { current: {} },
    currentTimeRef: { current: 0 }, pauseOffsetRef: { current: 0 }, isPlayingRef: { current: false },
    resetProjectAudio: noop, populateTrackPeaks: noop, loadTrackAudio: async () => {}, syncWebAudioGains: noop,
    stopPlayback: noop, pausePlayback: noop,
  };
  const axios = {
    async post(url, body) { calls.push(['POST', url, body]); return post(url, body); },
    async get(url) {
      calls.push(['GET', url]);
      return { data: { project: { id: url.split('/').pop(), name: 'Project', tracks: [] } } };
    },
  };
  const dependencies = {
    react, axios,
    '../config': { BACKEND_URL: 'http://backend' },
    './audiostudio/utils/projectPersistence': persistence,
    './audiostudio/hooks/useAudioEngine': { useAudioEngine: () => audio },
    './audiostudio/hooks/useProjectHistory': { useProjectHistory: () => ({ resetHistory: noop, pushHistory: noop }) },
    './audiostudio/hooks/useStudioLayout': { useStudioLayout: () => ({ layout: {}, updateLayout: noop }) },
    './audiostudio/hooks/useTimelineSelection': { useTimelineSelection: () => ({}) },
    './audiostudio/hooks/useClipEditor': { useClipEditor: () => ({}) },
    '../i18n/LanguageContext': { useLanguage: () => ({ t: (key) => key }) },
  };
  const module = { exports: {} };
  vm.runInNewContext(compiled, {
    module, exports: module.exports,
    require: (name) => dependencies[name] || new Proxy({}, { get: (_target, key) => key === '__esModule' ? true : String(key) }),
    localStorage: { getItem: () => null },
    setTimeout: () => 1, clearTimeout: noop,
  }, { filename: 'AudioStudioTab.jsx' });
  const tree = module.exports.default({ isActive: true });
  function find(node, type) {
    if (Array.isArray(node)) return node.map((child) => find(child, type)).find(Boolean);
    if (!node || typeof node !== 'object') return null;
    return node.type === type ? node.props : find(node.props?.children, type);
  }
  return {
    header: find(tree, 'DAWHeader'), modals: find(tree, 'StudioModals'), render: find(tree, 'RenderModal'),
    controls: find(tree, 'TrackLaneControls'), calls, project,
    current: () => refs[0].current,
  };
}

test('manual save uses save-state and Render flushes pending edits first', async () => {
  const app = setup();
  await app.header.saveProjectManual();
  assert.deepEqual(app.calls.map(([method, url]) => [method, url]), [['POST', 'http://backend/api/project/A/save-state']]);
  assert.equal(typeof app.header.onRender, 'function');
  app.controls.toggleMute('voice');
  await app.render.flush();
  assert.deepEqual(app.calls.map(([, url]) => url).slice(1), ['http://backend/api/project/A/save-state']);
  assert.ok('time_cuts' in app.calls[1][2].tracks[0], 'cut-time list is always saved so undo can clear it');
  assert.equal(app.calls[1][2].tracks[0].audio_version, null, 'undo can return to the original audio');
});

test('autosave is flushed before rendering a mix', async () => {
  const app = setup();
  app.controls.toggleMute('voice');
  await app.header.handleExportMix();
  assert.deepEqual(app.calls.map(([, url]) => url), [
    'http://backend/api/project/A/save-state', 'http://backend/api/project/A/render-mix',
  ]);
  assert.equal(app.calls[0][2].tracks[0].muted, true);
});

test('a failed save prevents export from using stale settings', async () => {
  const app = setup({ post: async (url) => {
    if (url.endsWith('/save-state')) throw new Error('offline');
    return { data: {} };
  } });
  app.controls.toggleMute('voice');
  await app.header.handleExportMix();
  assert.deepEqual(app.calls.map(([, url]) => url), ['http://backend/api/project/A/save-state']);
});

test('separation merges into current edits rather than its starting snapshot', async () => {
  let complete;
  let started;
  const requestStarted = new Promise((resolve) => { started = resolve; });
  const app = setup({ post: (url) => url.endsWith('/run-pass')
    ? new Promise((resolve) => { complete = resolve; started(); }) : Promise.resolve({ data: {} }) });
  const running = app.modals.handleRunPass();
  await requestStarted;
  app.controls.toggleMute('voice');
  complete({ data: { new_tracks: [{ id: 'stem' }] } });
  await running;
  assert.equal(app.current().tracks[0].muted, true);
  assert.deepEqual(app.current().tracks.map((item) => item.id), ['voice', 'stem']);
  await app.header.saveProjectManual();
});

test('late separation results leave the newly selected project untouched', async () => {
  let complete;
  let started;
  const requestStarted = new Promise((resolve) => { started = resolve; });
  const app = setup({ post: (url) => url.endsWith('/run-pass')
    ? new Promise((resolve) => { complete = resolve; started(); }) : Promise.resolve({ data: {} }) });
  const running = app.modals.handleRunPass();
  await requestStarted;
  await app.header.handleSelectProject('B');
  complete({ data: { new_tracks: [{ id: 'stem' }] } });
  await running;
  assert.equal(app.current().id, 'B');
  assert.equal(app.current().tracks.length, 0);
  assert.equal(app.calls.some(([, url]) => url.includes('/B/save-state')), false);
});
