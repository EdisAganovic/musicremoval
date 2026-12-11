"""Source-referenced, non-destructive clips shared by every Studio mixdown."""
import os

import numpy as np
import soundfile as sf


def silence_envelope(length, sample_rate, cuts):
    envelope = np.ones(length, dtype=np.float32)
    for cut in cuts or []:
        start = max(0, int(cut['start'] * sample_rate))
        end = min(length, int(cut['end'] * sample_rate))
        if start >= end:
            continue
        fade_out = min(max(0, int(cut.get('fade_out_ms', 100) * sample_rate / 1000)), int((end - start) * .48))
        fade_in = min(max(0, int(cut.get('fade_in_ms', 100) * sample_rate / 1000)), int((end - start) * .48))
        region = np.zeros(end - start, dtype=np.float32)
        if fade_out:
            region[:fade_out] = .5 * (1 + np.cos(np.linspace(0, np.pi, fade_out, endpoint=False)))
        if fade_in:
            region[-fade_in:] = .5 * (1 - np.cos(np.linspace(0, np.pi, fade_in, endpoint=False)))
        envelope[start:end] *= region
    return envelope


def render_clips(track, tracks, sample_rate=44100, check=lambda: None, cache=None):
    cache = {} if cache is None else cache
    sources = {t['id']: t for t in tracks}
    clips = track.get('clips') or []
    length = max(1, int((track.get('timeline_duration') or 0) * sample_rate),
                 max((int((c['start'] + c['duration']) * sample_rate) for c in clips), default=0))
    output = np.zeros((length, 2), dtype=np.float32)
    for clip in clips:
        check()
        source_id = clip['source_track_id']
        if source_id not in cache:
            source = sources.get(source_id)
            if not source or not os.path.exists(source['file_path']):
                raise ValueError(f'Missing audio source for clip: {source_id}')
            audio, rate = sf.read(source['file_path'], dtype='float32', always_2d=True)
            if rate != sample_rate:
                import resampy
                audio = resampy.resample(audio, rate, sample_rate, axis=0)
            if audio.shape[1] == 1:
                audio = np.repeat(audio, 2, axis=1)
            cache[source_id] = audio[:, :2]
        source = cache[source_id]
        source_start = int(clip['source_start'] * sample_rate)
        start = int(clip['start'] * sample_rate)
        count = min(int(clip['duration'] * sample_rate), len(source) - source_start, length - start)
        if count <= 0:
            continue
        samples = source[source_start:source_start + count].copy()
        if clip.get('source_cuts'):
            envelope = silence_envelope(len(source), sample_rate, clip['source_cuts'])
            samples *= envelope[source_start:source_start + count, None]
        elapsed = np.arange(count) / sample_rate
        duration = clip['duration']
        fade_in = min(duration / 2, clip.get('fade_in_ms', 0) / 1000)
        fade_out = min(duration / 2, clip.get('fade_out_ms', 0) / 1000)
        envelope = np.ones(count, dtype=np.float32)
        if fade_in:
            mask = elapsed < fade_in
            envelope[mask] *= .5 * (1 - np.cos(np.pi * elapsed[mask] / fade_in))
        if fade_out:
            mask = elapsed > duration - fade_out
            envelope[mask] *= .5 * (1 - np.cos(np.pi * np.maximum(0, duration - elapsed[mask]) / fade_out))
        output[start:start + count] += samples * envelope[:, None]
    return output
