"""Stream GPU parts from a WAV and stitch model outputs with boundary context."""
import math
import os
import shutil
import tempfile

import numpy as np
import soundfile as sf

_BLOCK = 65536


def _copy_frames(source, destination, start, end):
    source.seek(start)
    remaining = end - start
    while remaining > 0:
        block = source.read(min(_BLOCK, remaining), dtype="float64", always_2d=True)
        if not len(block):
            raise RuntimeError("Audio ended before its declared sample count")
        destination.write(block)
        remaining -= len(block)


def create_gpu_parts(source, plan, temp_dir_parent="_temp", context_seconds=2.0):
    if not plan or any(not math.isfinite(duration) or duration <= 0 for _, _, duration in plan):
        raise ValueError("GPU parts need positive finite durations")
    os.makedirs(temp_dir_parent, exist_ok=True)
    directory = tempfile.mkdtemp(dir=temp_dir_parent)
    from services.gpu_execution import register_temp_directory
    register_temp_directory(directory, temp_dir_parent)
    try:
        with sf.SoundFile(source) as audio:
            if audio.frames < len(plan):
                raise ValueError("Audio is too short for the selected GPU count")
            # Small files and three or more parts must not have overlapping stitch windows.
            context = round(max(0, min(context_seconds, min(length for _, _, length in plan) / 4)) * audio.samplerate)
            boundaries = [0]
            for index, (_, start, length) in enumerate(plan):
                boundary = audio.frames if index == len(plan) - 1 else round((start + length) * audio.samplerate)
                if boundary <= boundaries[-1] or boundary > audio.frames:
                    raise ValueError("GPU partition boundaries are outside the audio")
                boundaries.append(boundary)
            parts = []
            for index, (device, _, _) in enumerate(plan):
                core_start, core_end = boundaries[index:index + 2]
                start, end = max(0, core_start - context), min(audio.frames, core_end + context)
                path = os.path.join(directory, f"part_{index:03d}.wav")
                with sf.SoundFile(path, "w", samplerate=audio.samplerate, channels=audio.channels,
                                  subtype=audio.subtype) as output:
                    _copy_frames(audio, output, start, end)
                parts.append(dict(path=path, device=device, duration=(core_end - core_start) / audio.samplerate,
                                  core_start=core_start, core_end=core_end, start=start, end=end,
                                  sample_rate=audio.samplerate, source_frames=audio.frames))
        return directory, parts
    except BaseException:
        shutil.rmtree(directory, ignore_errors=True)
        raise


def join_gpu_parts(paths, parts, destination):
    """Crossfade context without changing the source timeline or loading whole parts."""
    from contextlib import ExitStack
    if len(paths) != len(parts) or not paths:
        raise ValueError("Every GPU part must have an output")
    os.makedirs(os.path.dirname(os.path.abspath(destination)), exist_ok=True)
    temporary = destination + ".joining.wav"
    try:
        with ExitStack() as stack:
            inputs = [stack.enter_context(sf.SoundFile(path)) for path in paths]
            rate, channels = inputs[0].samplerate, inputs[0].channels
            if any(audio.samplerate != rate or audio.channels != channels for audio in inputs):
                raise RuntimeError("GPU outputs have incompatible sample rates or channel counts")
            scale = rate / parts[0]["sample_rate"]
            total = round(parts[0]["source_frames"] * scale)
            starts = [round(part["start"] * scale) for part in parts]
            ends = [round(part["end"] * scale) for part in parts]
            # A resampler or filter can round a part length differently from global time.
            for index, audio in enumerate(inputs):
                required = ends[index] - starts[index]
                tolerance = max(2048, int(rate * 0.5))
                if audio.frames < required - tolerance:
                    raise RuntimeError(f"GPU output is shorter than its assigned audio (frames: {audio.frames}, required: {required})")
            output = stack.enter_context(sf.SoundFile(temporary, "w", samplerate=rate, channels=channels,
                                                      subtype=inputs[0].subtype))

            def read_range(index, start, end):
                audio = inputs[index]
                seek_pos = max(0, start - starts[index])
                audio.seek(seek_pos)
                block = audio.read(end - start, dtype="float64", always_2d=True)
                if len(block) < end - start:
                    missing = (end - start) - len(block)
                    if len(block) > 0:
                        pad = np.repeat(block[-1:], missing, axis=0)
                        block = np.concatenate([block, pad], axis=0)
                    else:
                        block = np.zeros((missing, channels), dtype="float64")
                return block

            cursor = 0
            for index in range(len(inputs)):
                if index == len(inputs) - 1:
                    end = total
                else:
                    boundary = round(parts[index]["core_end"] * scale)
                    # Both outputs must supply the same symmetric context around the cut.
                    context = max(0, min(ends[index] - boundary, boundary - starts[index + 1]))
                    end = boundary - context
                while cursor < end:
                    stop = min(end, cursor + _BLOCK)
                    output.write(read_range(index, cursor, stop))
                    cursor = stop
                if index < len(inputs) - 1:
                    stop = boundary + context
                    length = stop - cursor
                    offset = 0
                    while cursor < stop:
                        block_end = min(stop, cursor + _BLOCK)
                        left, right = read_range(index, cursor, block_end), read_range(index + 1, cursor, block_end)
                        # Complementary raised-cosine weights preserve identical predictions.
                        fraction = (np.arange(len(left)) + offset) / max(1, length - 1)
                        weight = ((1 - np.cos(np.pi * fraction)) / 2)[:, None]
                        output.write(left + (right - left) * weight)
                        offset += len(left)
                        cursor = block_end
        os.replace(temporary, destination)
        return destination
    except BaseException:
        if os.path.exists(temporary):
            os.remove(temporary)
        raise
