import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rulerTicks, selectionZoom, anchoredScroll } from '../src/components/audiostudio/utils/timelineViewport.js';

test('zooming keeps the same audio position under the pointer after horizontal scrolling', () => {
  const beforeWidth = 2000, beforeScroll = 700, pointer = 300;
  const fraction = (beforeScroll + pointer) / beforeWidth;
  const afterWidth = 5000;
  const afterScroll = anchoredScroll(afterWidth, fraction, pointer);
  assert.equal((afterScroll + pointer) / afterWidth, fraction);
});

test('selection zoom fits the chosen interval with margins and supports very short regions', () => {
  const zoom = selectionZoom(120, 20, 22, 1200, 288);
  const selectedPixels = (1200 * zoom - 288) * 2 / 120;
  assert.ok(Math.abs(selectedPixels - (1200 - 288) * .85) < 1e-8);
  assert.equal(selectionZoom(3600, 1, 1.001, 1200, 288), 1000);
  assert.equal(selectionZoom(120, 0, 120, 1200, 288), 1);
});

test('high zoom ruler renders only visible ticks with millisecond precision', () => {
  const ticks = rulerTicks(120, 1000000, .5, .501);
  assert.ok(ticks.length > 5 && ticks.length < 100);
  assert.ok(ticks[0].step < 1);
  assert.ok(ticks[0].time >= 59.9 && ticks.at(-1).time <= 60.2);
  assert.ok(rulerTicks(3600, 1000).length < 20);
});
