import { test } from 'node:test';
import assert from 'node:assert/strict';
import { trackClips, splitClips, deleteClipRange, trimClip, copyClipRange, pasteClipRange, clipFade } from '../src/components/audiostudio/utils/clipEdits.js';

const original = () => trackClips({ id: 'voice' }, 10);

test('split and edge extension preserve source offsets and original media bounds', () => {
  const split = splitClips(original(), 4);
  assert.deepEqual(split.map(c => [c.start, c.source_start, c.duration]), [[0, 0, 4], [4, 4, 6]]);
  assert.notEqual(split[0].id, split[1].id);
  assert.equal(split[0].fade_out_ms, 5);
  assert.equal(split[1].fade_in_ms, 5);
  const restored = trimClip(split[1], 'start', -100);
  assert.deepEqual([restored.start, restored.source_start, restored.duration], [0, 0, 10]);
  assert.equal(trimClip(split[0], 'end', 100).duration, 10);
  assert.equal(original()[0].duration, 10);
});

test('gap delete and ripple delete preserve exact source mapping', () => {
  const gap = deleteClipRange(original(), 2, 6);
  assert.deepEqual(gap.map(c => [c.start, c.source_start, c.duration]), [[0, 0, 2], [6, 6, 4]]);
  const ripple = deleteClipRange(original(), 2, 6, true);
  assert.deepEqual(ripple.map(c => [c.start, c.source_start, c.duration]), [[0, 0, 2], [2, 6, 4]]);
  assert.equal(trimClip(gap[0], 'end', 4).duration, 6);
  assert.equal(deleteClipRange(original(), 0, 10).length, 0);
});

test('clipboard paste inserts time across clip boundaries and retains the copied source', () => {
  const copied = copyClipRange(original(), 2, 5);
  assert.deepEqual(copied.map(c => [c.start, c.source_start, c.duration]), [[0, 2, 3]]);
  const destination = trackClips({ id: 'music' }, 10);
  const pasted = pasteClipRange(destination, copied, 4, 3);
  assert.deepEqual(pasted.map(c => [c.source_track_id, c.start, c.source_start, c.duration]), [
    ['music', 0, 0, 4], ['voice', 4, 2, 3], ['music', 7, 4, 6],
  ]);
  assert.equal(new Set(pasted.map(c => c.id)).size, 3);
  assert.equal(copied[0].start, 0);
});

test('legacy deletions migrate to gaps while legacy silence travels with its source', () => {
  const silence = { id: 's', start: 4, end: 5, cut_type: 'silence', fade_out_ms: 50 };
  const clips = trackClips({ id: 'voice', cuts: [{ id: 'd', start: 1, end: 3, cut_type: 'delete' }, silence] }, 10);
  assert.deepEqual(clips.map(c => [c.start, c.duration]), [[0, 1], [3, 7]]);
  assert.deepEqual(clips[1].source_cuts, [silence]);
  assert.deepEqual(clips.map(c => c.id), trackClips({ id: 'voice', cuts: [{ id: 'd', start: 1, end: 3, cut_type: 'delete' }, silence] }, 10).map(c => c.id));
  assert.deepEqual(trackClips({ id: 'voice', clips: [] }, 10), []);
});

test('edge fades start and end at zero, preserve the body and clamp on short clips', () => {
  const clip = { duration: .01, fade_in_ms: 100, fade_out_ms: 100 };
  assert.equal(clipFade(clip, 0), 0);
  assert.equal(clipFade(clip, .005), 1);
  assert.equal(clipFade(clip, .01), 0);
  assert.ok(Math.abs(clipFade(clip, .0025) - .5) < 1e-8);
});
