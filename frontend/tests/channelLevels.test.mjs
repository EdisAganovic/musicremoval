import { test } from 'node:test';
import assert from 'node:assert/strict';
import { measureChannel, readStereoLevels, channelActivity, meterPercent, SILENT_LEVELS } from '../src/components/audiostudio/utils/channelLevels.js';

test('silence produces no signal and an empty meter', () => {
  assert.equal(measureChannel(new Float32Array(2048)).rms, -Infinity);
  assert.equal(channelActivity(SILENT_LEVELS), 'No signal');
  assert.equal(meterPercent(-Infinity), 0);
});

test('left and right stay independent; a silent channel is not copied', () => {
  const signal = { getFloatTimeDomainData: target => target.fill(.5) };
  const silence = { getFloatTimeDomainData: target => target.fill(0) };
  const buffers = { l: new Float32Array(2048), r: new Float32Array(2048) };
  const left = readStereoLevels(signal, silence, buffers);
  assert.equal(channelActivity(left), 'Left only');
  assert.equal(left.r, -Infinity);
  assert.ok(Math.abs(left.peakL + 6.0206) < .0001);
  assert.equal(channelActivity(readStereoLevels(silence, signal, buffers)), 'Right only');
  assert.equal(channelActivity(readStereoLevels(signal, signal, buffers)), 'L + R active');
});

test('peak and RMS are distinct, including clipping and quiet signals', () => {
  const levels = measureChannel(new Float32Array([0, 0, 0, 1]));
  assert.equal(levels.peak, 0);
  assert.ok(Math.abs(levels.rms + 6.0206) < .0001);
  assert.ok(measureChannel(new Float32Array([1.5])).peak > 0);
  assert.equal(meterPercent(5), 100);
  assert.equal(channelActivity({ l: -65, r: -65 }), 'No signal');
});
