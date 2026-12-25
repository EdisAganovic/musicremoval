import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const HOOK_PATH = new URL("../src/components/audiostudio/hooks/useAudioEngine.js", import.meta.url);
const AUDIO_MATH_URL = new URL("../src/components/audiostudio/utils/audioMath.js", import.meta.url).href;
const CUT_ENVELOPE_URL = new URL("../src/components/audiostudio/utils/cutEnvelope.js", import.meta.url).href;
const CHANNEL_LEVELS_URL = new URL("../src/components/audiostudio/utils/channelLevels.js", import.meta.url).href;

// Browsers throw NotSupportedError when an event lands inside a scheduled curve.
function assertNoOverlap(scheduled, start, end) {
  const lastCancel = scheduled.map((e) => e.type).lastIndexOf("cancelScheduledValues");
  for (const event of scheduled.slice(lastCancel + 1)) {
    const at = event.time ?? event.startTime;
    const inside = event.type === "setValueCurveAtTime" && start < at + event.duration && end >= at && !(start === end && start === at);
    if (inside || (end > start && at > start && at < end)) throw new Error("NotSupportedError: overlapping automation");
  }
}

class MockAudioParam {
  constructor(initialValue = 1) {
    this.value = initialValue;
    this.scheduled = [];
  }

  cancelScheduledValues(startTime) {
    this.scheduled.push({ type: "cancelScheduledValues", startTime });
  }

  setValueAtTime(value, time) {
    assertNoOverlap(this.scheduled, time, time);
    this.value = value;
    this.scheduled.push({ type: "setValueAtTime", value, time });
  }

  linearRampToValueAtTime(value, endTime) {
    this.value = value;
    this.scheduled.push({ type: "linearRampToValueAtTime", value, endTime });
  }

  setValueCurveAtTime(values, startTime, duration) {
    assertNoOverlap(this.scheduled, startTime, startTime + duration);
    this.scheduled.push({
      type: "setValueCurveAtTime",
      values: Array.from(values),
      startTime,
      duration,
    });
  }
}

class MockGainNode {
  constructor() {
    this.gain = new MockAudioParam(1);
    this.channelCount = 2;
    this.channelCountMode = "max";
    this.connectedTo = [];
  }

  connect(dest) {
    this.connectedTo.push(dest);
  }
}

class MockBufferSourceNode {
  constructor() {
    this.buffer = null;
    this.connectedTo = [];
    this.started = [];
    this.stopped = 0;
    this.disconnected = 0;
  }

  connect(dest) {
    this.connectedTo.push(dest);
  }

  start(when = 0, offset = 0, duration) {
    this.started.push({ when, offset, ...(duration === undefined ? {} : { duration }) });
  }

  stop() {
    this.stopped += 1;
  }

  disconnect() {
    this.disconnected += 1;
  }
}

function createMockAudioContextClass(trackDurations = {}) {
  const contexts = [];

  class MockAudioContext {
    constructor() {
      this.currentTime = 0;
      this.state = "running";
      this.destination = { isDestination: true };
      this.gainNodes = [];
      this.createdSources = [];
      contexts.push(this);
    }

    resume() {
      this.state = "running";
      return Promise.resolve();
    }

    suspend() {
      this.state = "suspended";
      return Promise.resolve();
    }

    createGain() {
      const node = new MockGainNode();
      this.gainNodes.push(node);
      return node;
    }

    createAnalyser() {
      return {
        fftSize: 2048,
        getFloatTimeDomainData(buf) {
          buf.fill(0);
        },
      };
    }

    createChannelSplitter() {
      return { connect() {} };
    }

    createStereoPanner() {
      return {
        pan: new MockAudioParam(0),
        connect() {},
      };
    }

    createBufferSource() {
      const src = new MockBufferSourceNode();
      this.createdSources.push(src);
      return src;
    }

    decodeAudioData() {
      const dur = trackDurations.next ?? 20;
      return Promise.resolve({
        duration: dur,
        getChannelData: () => new Float32Array(1200),
      });
    }
  }

  return { MockAudioContext, contexts };
}

function createReactMock() {
  const states = [];
  const refs = [];
  const effects = [];
  let stateIdx = 0;
  let refIdx = 0;
  let effectIdx = 0;

  const depsChanged = (prev, next) => {
    if (!prev || !next) return true;
    if (prev.length !== next.length) return true;
    for (let i = 0; i < next.length; i++) {
      if (!Object.is(prev[i], next[i])) return true;
    }
    return false;
  };

  return {
    react: {
      useState(init) {
        const i = stateIdx++;
        if (!(i in states)) {
          states[i] = typeof init === "function" ? init() : init;
        }
        const setState = (val) => {
          states[i] = typeof val === "function" ? val(states[i]) : val;
        };
        return [states[i], setState];
      },
      useRef(init) {
        const i = refIdx++;
        if (!(i in refs)) {
          refs[i] = { current: init };
        }
        return refs[i];
      },
      useCallback(fn) {
        return fn;
      },
      useEffect(fn, deps) {
        const i = effectIdx++;
        effects[i] = { fn, deps, prevDeps: effects[i]?.prevDeps, cleanup: effects[i]?.cleanup };
      },
    },
    beginRender() {
      stateIdx = 0;
      refIdx = 0;
      effectIdx = 0;
    },
    flushEffects() {
      for (const eff of effects) {
        if (!eff) continue;
        if (eff.prevDeps === undefined || depsChanged(eff.prevDeps, eff.deps)) {
          if (typeof eff.cleanup === "function") {
            eff.cleanup();
          }
          eff.cleanup = eff.fn();
          eff.prevDeps = eff.deps;
        }
      }
    },
  };
}

let cachedUseAudioEngine = null;
async function loadHookModule() {
  if (cachedUseAudioEngine) return cachedUseAudioEngine;
  const raw = fs.readFileSync(HOOK_PATH, "utf8");
  const transformed = raw
    .replace('"../utils/scheduleClips.js"', JSON.stringify(new URL('../src/components/audiostudio/utils/scheduleClips.js', import.meta.url).href))
    .replace(
      /import\s*\{\s*useState,\s*useRef,\s*useCallback,\s*useEffect\s*\}\s*from\s*["']react["'];/,
      [
        "const useState = (...args) => globalThis.__AUDIO_ENGINE_TEST_MOCKS__.react.useState(...args);",
        "const useRef = (...args) => globalThis.__AUDIO_ENGINE_TEST_MOCKS__.react.useRef(...args);",
        "const useCallback = (...args) => globalThis.__AUDIO_ENGINE_TEST_MOCKS__.react.useCallback(...args);",
        "const useEffect = (...args) => globalThis.__AUDIO_ENGINE_TEST_MOCKS__.react.useEffect(...args);",
      ].join("\n")
    )
    .replace(
      /import\s+axios\s+from\s*["']axios["'];/,
      "const axios = { get: (...args) => globalThis.__AUDIO_ENGINE_TEST_MOCKS__.axios.get(...args) };"
    )
    .replace(
      /import\s*\{\s*BACKEND_URL\s*\}\s*from\s*["']\.\.\/\.\.\/\.\.\/config["'];/,
      'const BACKEND_URL = "http://localhost:5170";'
    )
    .replace(
      /import\s*\{\s*generatePeaks\s*\}\s*from\s*["']\.\.\/utils\/audioMath["'];/,
      `import { generatePeaks } from "${AUDIO_MATH_URL}";`
    )
    .replace('"../utils/cutEnvelope.js"', `"${CUT_ENVELOPE_URL}"`)
    .replace(
      /import\s*\{\s*SILENT_LEVELS,\s*readStereoLevels\s*\}\s*from\s*["']\.\.\/utils\/channelLevels["'];/,
      `import { SILENT_LEVELS, readStereoLevels } from "${CHANNEL_LEVELS_URL}";`
    );

  const dataUrl = `data:text/javascript;base64,${Buffer.from(transformed, "utf8").toString("base64")}`;
  const mod = await import(dataUrl);
  cachedUseAudioEngine = mod.useAudioEngine;
  return cachedUseAudioEngine;
}

async function setupEngine({ duration = 20, looping = false } = {}) {
  const useAudioEngine = await loadHookModule();
  const reactMock = createReactMock();
  const trackDurations = { next: duration };
  const { MockAudioContext, contexts } = createMockAudioContextClass(trackDurations);

  const rafCallbacks = new Map();
  let nextRafId = 1;

  globalThis.window = { AudioContext: MockAudioContext };
  globalThis.document = { hidden: false };
  globalThis.requestAnimationFrame = (cb) => {
    const id = nextRafId++;
    rafCallbacks.set(id, cb);
    return id;
  };
  globalThis.cancelAnimationFrame = (id) => {
    rafCallbacks.delete(id);
  };
  globalThis.__AUDIO_ENGINE_TEST_MOCKS__ = {
    react: reactMock.react,
    axios: {
      get: () => Promise.resolve({ data: new ArrayBuffer(8) }),
    },
  };

  const videoRef = { current: null };
  const isLoopingRef = { current: looping };
  const getProjectDuration = () => duration;

  const render = () => {
    reactMock.beginRender();
    const hook = useAudioEngine({ videoRef, isLoopingRef, getProjectDuration, isActive: true });
    reactMock.flushEffects();
    return hook;
  };

  const engine = render();
  const flushRaf = () => {
    const pending = Array.from(rafCallbacks.values());
    rafCallbacks.clear();
    pending.forEach((cb) => cb());
  };

  return {
    engine,
    contexts,
    trackDurations,
    isLoopingRef,
    flushRaf,
  };
}

test("syncWebAudioGains schedules cuts at elapsed live position during playback", async () => {
  const { engine, contexts } = await setupEngine({ duration: 20 });
  const track = { id: "t1", audio_url: "/t1.wav", volume: 1.0, muted: false, solo: false, cuts: [] };

  await engine.loadTrackAudio(track);
  const ctx = contexts[0];
  const trackGain = ctx.gainNodes[1];

  ctx.currentTime = 10.0;
  engine.startPlayback([track]);

  // Advance live playback by 4.0s (live timeline position = 4.0s)
  ctx.currentTime = 14.0;
  trackGain.gain.scheduled.length = 0;

  const updatedTrack = {
    ...track,
    cuts: [{ start: 7.0, end: 9.0, fade_out_ms: 100, fade_in_ms: 100 }],
  };
  engine.syncWebAudioGains([updatedTrack]);

  // Cut at 7.0s should be scheduled at 14.0 + (7.0 - 4.0) = 17.0s, not 21.0s
  const fadeOutSet = trackGain.gain.scheduled.find(
    (e) => e.type === "setValueAtTime" && e.value === 1.0 && Math.abs(e.time - 17.0) < 1e-6
  );
  assert.ok(fadeOutSet, `Expected cut start at ctx time 17.0, got ${JSON.stringify(trackGain.gain.scheduled)}`);

  const silenceSet = trackGain.gain.scheduled.find(
    (e) => e.type === "setValueAtTime" && e.value === 0.0 && Math.abs(e.time - 17.1) < 1e-6
  );
  assert.ok(silenceSet, "Expected silence scheduled at 17.1");

  const fadeInCurve = trackGain.gain.scheduled.find(
    (e) => e.type === "setValueCurveAtTime" && Math.abs(e.startTime - 18.9) < 1e-6
  );
  assert.ok(fadeInCurve, "Expected fade-in curve scheduled at 18.9");

  // Advance inside the cut (live timeline position = 8.0s)
  ctx.currentTime = 18.0;
  trackGain.gain.scheduled.length = 0;
  engine.syncWebAudioGains([updatedTrack]);

  const initialMidCut = trackGain.gain.scheduled.find(
    (e) => e.type === "setValueAtTime" && e.value === 0.0 && Math.abs(e.time - 18.0) < 1e-6
  );
  assert.ok(initialMidCut, "Expected initial gain 0.0 when syncing mid-cut");
});

test("syncWebAudioGains stops and silences tracks removed from active list", async () => {
  const { engine, contexts } = await setupEngine({ duration: 20 });
  const t1 = { id: "t1", audio_url: "/t1.wav", volume: 1.0, muted: false, solo: false, cuts: [] };
  const t2 = { id: "t2", audio_url: "/t2.wav", volume: 1.0, muted: false, solo: false, cuts: [] };

  await engine.loadTrackAudio(t1);
  await engine.loadTrackAudio(t2);
  const ctx = contexts[0];
  const t2Gain = ctx.gainNodes[2];

  ctx.currentTime = 2.0;
  engine.startPlayback([t1, t2]);
  const [src1, src2] = ctx.createdSources;

  ctx.currentTime = 5.0;
  t2Gain.gain.scheduled.length = 0;
  engine.syncWebAudioGains([t1]);

  assert.equal(src1.stopped, 0);
  assert.equal(src2.stopped, 1);
  assert.equal(src2.disconnected, 1);
  const silenced = t2Gain.gain.scheduled.find(
    (e) => e.type === "setValueAtTime" && e.value === 0.0 && Math.abs(e.time - 5.0) < 1e-6
  );
  assert.ok(silenced, "Expected removed track gain node to be silenced at currentTime");
});

test("seekTo schedules from target position when paused and restarts at target when playing", async () => {
  const { engine, contexts } = await setupEngine({ duration: 20 });
  const track = {
    id: "t1",
    audio_url: "/t1.wav",
    volume: 1.0,
    muted: false,
    solo: false,
    cuts: [{ start: 6.0, end: 8.0, fade_out_ms: 100, fade_in_ms: 100 }],
  };

  await engine.loadTrackAudio(track);
  const ctx = contexts[0];
  const trackGain = ctx.gainNodes[1];

  // Paused seek to 2.0s at ctx.currentTime = 50.0
  ctx.currentTime = 50.0;
  trackGain.gain.scheduled.length = 0;
  engine.seekTo(2.0, [track]);

  assert.equal(engine.pauseOffsetRef.current, 2.0);
  assert.equal(engine.currentTimeRef.current, 2.0);
  const pausedCutStart = trackGain.gain.scheduled.find(
    (e) => e.type === "setValueAtTime" && e.value === 1.0 && Math.abs(e.time - 54.0) < 1e-6
  );
  assert.ok(pausedCutStart, "Expected paused seek to schedule cut at 50 + (6 - 2) = 54.0");

  // Start playing from 2.0s, advance 1.5s, then seek while playing to 4.0s
  engine.startPlayback([track]);
  ctx.currentTime = 51.5;
  trackGain.gain.scheduled.length = 0;
  engine.seekTo(4.0, [track]);

  assert.equal(ctx.createdSources.length, 2);
  assert.deepEqual(ctx.createdSources[1].started, [{ when: 0, offset: 4.0 }]);
  const playingCutStart = trackGain.gain.scheduled.find(
    (e) => e.type === "setValueAtTime" && e.value === 1.0 && Math.abs(e.time - 53.5) < 1e-6
  );
  assert.ok(playingCutStart, "Expected playing seek to schedule cut at 51.5 + (6 - 4) = 53.5");
});

test("full timeline loop restarts audio sources audibly with latest track edits", async () => {
  const { engine, contexts, flushRaf } = await setupEngine({ duration: 10, looping: true });
  const track = { id: "t1", audio_url: "/t1.wav", volume: 1.0, muted: false, solo: false, cuts: [] };

  await engine.loadTrackAudio(track);
  const ctx = contexts[0];
  const trackGain = ctx.gainNodes[1];

  ctx.currentTime = 0.0;
  engine.startPlayback([track]);
  assert.equal(ctx.createdSources.length, 1);

  // Edit track during playback via syncWebAudioGains
  ctx.currentTime = 3.0;
  const editedTrack = {
    ...track,
    volume: 0.5,
    cuts: [{ start: 2.0, end: 4.0, fade_out_ms: 100, fade_in_ms: 100 }],
  };
  engine.syncWebAudioGains([editedTrack]);

  // Reach full project duration (10.0s) and trigger RAF playhead update
  ctx.currentTime = 10.0;
  trackGain.gain.scheduled.length = 0;
  flushRaf();

  assert.equal(ctx.createdSources[0].stopped, 1, "Previous source should be stopped on wrap");
  assert.equal(ctx.createdSources.length, 2, "New source should be created on full timeline wrap");
  assert.deepEqual(ctx.createdSources[1].started, [{ when: 0, offset: 0 }]);

  // Restarted playback must use the latest edited volume and cuts
  const restartedCut = trackGain.gain.scheduled.find(
    (e) => e.type === "setValueAtTime" && e.value === 0.5 && Math.abs(e.time - 12.0) < 1e-6
  );
  assert.ok(restartedCut, "Expected restarted loop to schedule latest cut at 12.0 with volume 0.5");
});

test("hard cuts mute the complete gap and restore sound exactly at its end", async () => {
  const { engine, contexts } = await setupEngine({ duration: 20 });
  const track = { id: "t1", audio_url: "/t1.wav", volume: 1, cuts: [
    { start: 2, end: 6, fade_out_ms: 0, fade_in_ms: 0 },
    { start: 4, end: 8, fade_out_ms: 0, fade_in_ms: 0 },
    { start: 10, end: 12, fade_out_ms: 0, fade_in_ms: 0 },
  ] };
  await engine.loadTrackAudio(track);
  const ctx = contexts[0];
  const gain = ctx.gainNodes[1].gain;
  engine.startPlayback([track]);
  const restoredInsideGap = gain.scheduled.filter((event) =>
    event.type === "setValueAtTime" && event.value === 1 && event.time > 2 && event.time < 8);
  assert.equal(restoredInsideGap.length, 0);
  for (const [offset, expected] of [[2, 0], [5, 0], [8, 1], [10, 0], [12, 1]]) {
    gain.scheduled.length = 0;
    engine.seekTo(offset, [track]);
    const initial = gain.scheduled.find((event) => event.type === "setValueAtTime" && event.time === ctx.currentTime);
    assert.equal(initial?.value, expected, `gain at ${offset}s`);
  }
});

test("overlapping silences with fades still play, from any position", async () => {
  const { engine, contexts } = await setupEngine({ duration: 20 });
  const track = { id: "t1", audio_url: "/t1.wav", volume: 0.8, cuts: [
    { start: 1, end: 3, fade_out_ms: 100, fade_in_ms: 100 },
    { start: 2.95, end: 5, fade_out_ms: 100, fade_in_ms: 100 },
    { start: 4.2, end: 4.4, fade_out_ms: 50, fade_in_ms: 50 },
    { start: 5, end: 6, fade_out_ms: 480, fade_in_ms: 480 },
  ] };
  await engine.loadTrackAudio(track);
  contexts[0].currentTime = 7.123;
  engine.startPlayback([track]);
  assert.equal(contexts[0].createdSources.length, 1);
  for (const offset of [0.5, 1.05, 2.93, 2.97, 3.02, 4.3, 4.96, 5.3, 6]) engine.seekTo(offset, [track]);
  assert.equal(contexts[0].gainNodes[1].channelCountMode, "explicit", "mono tracks must upmix like the export");
});

test("clips schedule source offsets, preserve fades when seeking and restart after live moves", async () => {
  const { engine, contexts } = await setupEngine({ duration: 20 });
  const source = { id: 'source', audio_url: '/source.wav', muted: true, cuts: [] };
  const target = { id: 'target', audio_url: '/target.wav', volume: .5, cuts: [], clips: [
    { id: 'c', source_track_id: 'source', start: 5, source_start: 2, duration: 3, source_duration: 20, fade_in_ms: 5, fade_out_ms: 5 },
  ] };
  await engine.loadTrackAudio(source);
  await engine.loadTrackAudio(target);
  const ctx = contexts[0];
  ctx.currentTime = 100;
  engine.startPlayback([source, target]);
  assert.deepEqual(ctx.createdSources[1].started, [{ when: 105, offset: 2, duration: 3 }]);
  const fade = ctx.gainNodes.at(-1).gain.scheduled.filter(e => e.type === 'setValueCurveAtTime');
  assert.equal(fade.length, 2);
  assert.equal(fade[0].values[0], 0);
  assert.equal(fade[1].values.at(-1), 0);
  engine.seekTo(6, [source, target]);
  assert.deepEqual(ctx.createdSources.at(-1).started, [{ when: 100, offset: 3, duration: 2 }]);
  const old = ctx.createdSources.at(-1);
  ctx.currentTime = 101;
  const moved = { ...target, clips: [{ ...target.clips[0], start: 10 }] };
  engine.syncWebAudioGains([source, moved]);
  assert.equal(old.stopped, 1);
  assert.deepEqual(ctx.createdSources.at(-1).started, [{ when: 104, offset: 2, duration: 3 }]);
});

test("playRegion preserves selection loop restart and non-looping stop at region end", async () => {
  const { engine, contexts, flushRaf } = await setupEngine({ duration: 20, looping: false });
  const track = { id: "t1", audio_url: "/t1.wav", volume: 1.0, muted: false, solo: false, cuts: [] };

  await engine.loadTrackAudio(track);
  const ctx = contexts[0];

  // Looping selection [5.0, 8.0] with 1.0s pre-roll => starts & restarts at 4.0
  ctx.currentTime = 100.0;
  engine.playRegion([track], 5.0, 8.0, { loop: true, preRoll: 1.0 });
  assert.equal(ctx.createdSources.length, 1);
  assert.deepEqual(ctx.createdSources[0].started, [{ when: 0, offset: 4.0 }]);

  // Reach region.end (4.0 + 4.0 = 8.0)
  ctx.currentTime = 104.0;
  flushRaf();

  assert.equal(ctx.createdSources.length, 2);
  assert.deepEqual(ctx.createdSources[1].started, [{ when: 0, offset: 4.0 }]);
  assert.equal(engine.pauseOffsetRef.current, 4.0);
  assert.equal(engine.isPlayingRef.current, true);

  // Non-looping selection [5.0, 8.0] without pre-roll => pauses and rewinds to 5.0
  ctx.currentTime = 200.0;
  engine.playRegion([track], 5.0, 8.0, { loop: false, preRoll: 0 });
  assert.equal(ctx.createdSources.length, 3);
  assert.deepEqual(ctx.createdSources[2].started, [{ when: 0, offset: 5.0 }]);

  ctx.currentTime = 203.0;
  flushRaf();

  assert.equal(engine.isPlayingRef.current, false);
  assert.equal(engine.pauseOffsetRef.current, 5.0);
  assert.equal(engine.currentTimeRef.current, 5.0);
});
