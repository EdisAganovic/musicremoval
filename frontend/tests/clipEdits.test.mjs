import { test } from 'node:test';
import assert from 'node:assert/strict';
import { trackClips, splitClips, deleteClipRange, trimClip, copyClipRange, pasteClipRange, clipFade, clipSilenceRegions, removeSourceCut } from '../src/components/audiostudio/utils/clipEdits.js';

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

test('legacy deleted-cut fades move onto the new clip edges', () => {
  const clips = trackClips({ id: 'voice', cuts: [{ id: 'd', start: 2, end: 4, cut_type: 'delete', fade_out_ms: 80, fade_in_ms: 120 }] }, 10);
  assert.deepEqual(clips.map(c => [c.start, c.duration, c.fade_in_ms, c.fade_out_ms]), [[0, 2, 0, 80], [4, 6, 120, 0]]);
  const defaults = trackClips({ id: 'voice', cuts: [{ id: 'd', start: 2, end: 4, deleted: true }] }, 10);
  assert.deepEqual(defaults.map(c => [c.fade_in_ms, c.fade_out_ms]), [[0, 100], [100, 0]]);
});

test('legacy clip ids do not depend on the fallback source duration', () => {
  const track = { id: 'voice', cuts: [{ id: 'd', start: 2, end: 4, cut_type: 'delete' }] };
  assert.deepEqual(trackClips(track, 10).map(c => c.id), trackClips(track, 30).map(c => c.id));
});

test('clip silence maps to timeline regions inside the clip and can be removed', () => {
  const clip = { id: 'c', start: 5, source_start: 2, duration: 4, source_cuts: [{ id: 's', start: 3, end: 4 }, { id: 'far', start: 20, end: 21 }] };
  assert.deepEqual(clipSilenceRegions(clip), [{ id: 's', clipId: 'c', start: 6, end: 7 }]);
  const [cleared] = removeSourceCut([clip], 'c', 's');
  assert.deepEqual(cleared.source_cuts.map(c => c.id), ['far']);
});

test('removing silence from a pasted clip leaves the original silenced', () => {
  const original = { id: 'a', start: 0, source_start: 0, duration: 4, source_cuts: [{ id: 's', start: 1, end: 2 }] };
  const clips = pasteClipRange([original], copyClipRange([original], 0, 4), 4, 4);
  const [region] = clipSilenceRegions(clips[1]);
  const edited = removeSourceCut(clips, region.clipId, region.id);
  assert.equal(edited[0], original);
  assert.equal(clipSilenceRegions(edited[0]).length, 1);
  assert.deepEqual(clipSilenceRegions(edited[1]), []);
});

test('cut-time keeps the right video parts and maps timeline to video time', async () => {
  const { keepSegments, sourceTimeAt, projectTimeCuts } = await import('../src/components/audiostudio/utils/clipEdits.js');
  // Cut 10-20s, then (on the shortened timeline) 30-35s = original 40-45s.
  const cuts = [{ start: 10, end: 20 }, { start: 30, end: 35 }];
  assert.deepEqual(keepSegments(cuts, 60), [[0, 10], [20, 40], [45, 60]]);
  assert.equal(sourceTimeAt(cuts, 5), 5);
  assert.equal(sourceTimeAt(cuts, 10), 20);
  assert.equal(sourceTimeAt(cuts, 31), 46);
  assert.equal(sourceTimeAt([], 31), 31);
  assert.deepEqual(projectTimeCuts([{ time_cuts: cuts }, { id: 'new stem' }]), cuts);
});

test('markers and regions follow cut time and return when it is undone', async () => {
  const { timelineTimeAt, timelineRegions, sourceTimeAt } = await import('../src/components/audiostudio/utils/clipEdits.js');
  const cuts = [{ start: 2, end: 4 }, { start: 5, end: 6 }]; // the second removes 7-8 of the original
  assert.equal(timelineTimeAt([], 8), 8);
  assert.equal(timelineTimeAt(cuts, 1), 1);
  assert.equal(timelineTimeAt(cuts, 3), null);
  assert.equal(timelineTimeAt(cuts, 9), 6);
  assert.equal(sourceTimeAt(cuts, timelineTimeAt(cuts, 9)), 9);
  assert.deepEqual(timelineRegions(cuts, { start: 1, end: 5 }).map(r => [r.start, r.end]), [[1, 2], [2, 3]]);
  assert.deepEqual(timelineRegions(cuts, { start: 2.5, end: 3.5 }), []);
});

test('overlapping silences combine without overlapping automation', async () => {
  const { cutGainPieces } = await import('../src/components/audiostudio/utils/cutEnvelope.js');
  const pieces = cutGainPieces([{ start: 1, end: 3, fade_in_ms: 100, fade_out_ms: 100 }, { start: 2.95, end: 5, fade_in_ms: 100, fade_out_ms: 100 }]);
  pieces.forEach((piece, i) => { if (piece.curve) assert.ok(piece.end <= pieces[i + 1].start + 1e-9); });
  const bump = pieces.filter(p => p.curve && p.start > 2 && p.end < 4);
  assert.ok(bump.every(p => Math.max(...p.curve) <= 1) && bump.length > 0);
  assert.equal(pieces.at(-1).value, 1);
  assert.equal(pieces.at(-1).start, 5);
  assert.deepEqual(cutGainPieces([], 3), [{ start: 3, value: 1 }]);
});
