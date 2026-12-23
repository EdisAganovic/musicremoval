"""
MODULE: module_roformer.py - MEL-BAND ROFORMER & MDX23C BGM SEPARATION ENGINE

ROLE: Specialized Background Music (BGM) separation for Movies, Anime, and Cartoons.
      Extracts background music scores while preserving dialogue, speech,
      screaming, Foley, and cartoon sound effects (SFX) intact in the primary output stem.
      Supports target CUDA device allocation (multi-GPU) and configurable batch size scaling.
"""
import os
import sys
import tempfile
import threading
import torch
from modules.gpu_partitioning import plan_gpu_partitions
try:
    from modules.gpu_audio_parts import create_gpu_parts, join_gpu_parts
except ImportError:
    from backend.modules.gpu_audio_parts import create_gpu_parts, join_gpu_parts

from services.gpu_execution import serialized_gpu_job, retry_part, register_temp_directory

try:
    from modules.module_cuda import get_available_cuda_devices, get_gpu_batch_size, set_gpu_batch_size
except ImportError:
    try:
        from module_cuda import get_available_cuda_devices, get_gpu_batch_size, set_gpu_batch_size
    except ImportError:
        from backend.modules.module_cuda import get_available_cuda_devices, get_gpu_batch_size, set_gpu_batch_size
from services.gpu_workload_stats import GpuWorkloadStats
from colorama import Fore, Style
from tqdm import tqdm
from module_ffmpeg import get_audio_duration, FFMPEG_EXE, split_audio_into_segments

try:
    from core.constants import DEFAULT_ROFORMER_MODEL, DEFAULT_ROFORMER_BATCH_SIZE
except ImportError:
    from backend.core.constants import DEFAULT_ROFORMER_MODEL, DEFAULT_ROFORMER_BATCH_SIZE

try:
    from services.process_manager import tracked_run
except ImportError:
    import subprocess
    tracked_run = subprocess.run

# Directory to cache downloaded model weights
MODEL_CACHE_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "pretrained_models", "audio_separator_models"))
DEFAULT_BGM_MODEL = DEFAULT_ROFORMER_MODEL
_ROFORMER_LOAD_LOCK = threading.Lock()


class TqdmProgressHook:
    """Intercepts tqdm updates from audio_separator and maps progress to the task progress_callback."""
    _lock = threading.RLock()
    _local = threading.local()
    _users = 0
    _original = None
    def __init__(self, callback, start_pct=20, end_pct=85, desc_prefix="Roformer"):
        self.callback = callback
        self.start_pct = start_pct
        self.end_pct = end_pct
        self.desc_prefix = desc_prefix

    def __enter__(self):
        cls = type(self)
        with cls._lock:
            self.previous = getattr(cls._local, "hook", None)
            cls._local.hook = self
            if cls._users == 0:
                original = tqdm.update
                cls._original = original
                def hooked_update(pbar_self, n=1):
                    result = original(pbar_self, n)
                    hook = getattr(cls._local, "hook", None)
                    if hook and hook.callback and getattr(pbar_self, "total", 0):
                        fraction = min(1.0, max(0.0, pbar_self.n / pbar_self.total))
                        hook.callback(f"{hook.desc_prefix} ({int(fraction * 100)}%)",
                                      hook.start_pct + fraction * (hook.end_pct - hook.start_pct))
                    return result
                tqdm.update = hooked_update
            cls._users += 1
        return self

    def __exit__(self, exc_type, exc_val, exc_tb):
        cls = type(self)
        with cls._lock:
            cls._local.hook = self.previous
            cls._users -= 1
            if cls._users == 0:
                tqdm.update = cls._original


@serialized_gpu_job('Roformer')
def separate_with_roformer(
    temp_audio_wav_path: str,
    output_base_dir: str,
    base_audio_name_no_ext: str,
    model_filename: str = DEFAULT_BGM_MODEL,
    pre_split_segments: list = None,
    want_instrumental: bool = False,
    progress_callback: callable = None,
    device_str: str = None,
    roformer_batch_size: int = DEFAULT_ROFORMER_BATCH_SIZE
):
    """
    Separates background music from dialogue & SFX using audio-separator with Mel-Band Roformer BGM / MDX models.

    Args:
        temp_audio_wav_path: Path to the source WAV file.
        output_base_dir: Directory where outputs are saved.
        base_audio_name_no_ext: Base name for files.
        model_filename: Model checkpoint filename (e.g. 'mel_band_roformer_bgm_crowd.ckpt').
        pre_split_segments: Optional list of pre-split audio segments.
        want_instrumental: If True, returns (vocal_or_dialogue_sfx_path, music_instrumental_path).
        progress_callback: Optional callback fn(step_str, progress_int) to report real-time percentage.
        device_str: Target CUDA device (e.g. 'cuda:0', 'cuda:1').
        roformer_batch_size: Parallel chunk batch size (default 4 for accelerated throughput).

    Returns:
        tuple: (path_to_dialogue_sfx_wav, path_to_music_instrumental_wav_or_None, temp_segments_dir)
    """
    selected_devices = [device_str] if device_str else get_available_cuda_devices()
    target_model_id = model_filename or DEFAULT_BGM_MODEL
    batch_sizes = {
        gpu: get_gpu_batch_size(gpu, default=roformer_batch_size, model_id=target_model_id)
        for gpu in selected_devices
    }
    device_str = selected_devices[0]
    effective_batch_size = batch_sizes.get(device_str, max(1, int(roformer_batch_size or 4)))
    print(f"\n{Fore.CYAN}--- Separating with Mel-Band Roformer BGM Model: {model_filename} on {device_str} (Batch Size: {effective_batch_size}) ---{Style.RESET_ALL}")
    os.makedirs(output_base_dir, exist_ok=True)
    os.makedirs(MODEL_CACHE_DIR, exist_ok=True)

    if progress_callback:
        progress_callback("Initializing Roformer BGM Engine", 20)

    use_native_fp16 = False
    try:
        use_native_fp16 = str(device_str).startswith("cuda") and torch.cuda.is_available()
        torch_lib = os.path.join(os.path.dirname(torch.__file__), "lib")
        if os.path.exists(torch_lib):
            if hasattr(os, "add_dll_directory"):
                os.add_dll_directory(torch_lib)
            if torch_lib not in os.environ.get("PATH", ""):
                os.environ["PATH"] = torch_lib + os.pathsep + os.environ.get("PATH", "")
    except Exception:
        pass

    try:
        from audio_separator.separator import Separator
    except ImportError:
        print(f"{Fore.RED}Error: audio-separator package is not installed.{Style.RESET_ALL}")
        raise RuntimeError("audio-separator package is required for Roformer BGM model.")

    audio_duration = get_audio_duration(temp_audio_wav_path)
    if audio_duration is None:
        print(f"{Fore.RED}Failed to determine audio duration for Roformer separation.{Style.RESET_ALL}")
        return None, None, None

    def process_single_file(input_wav, out_dir, cb=None, start_p=20, end_p=85, label="Roformer", target_device="cuda:0", batch_size=None):
        cur_bs = max(1, int(batch_size if batch_size is not None else batch_sizes.get(target_device, effective_batch_size)))
        device_fp16 = use_native_fp16 and str(target_device).startswith("cuda")
        separator = Separator(
            output_dir=out_dir, output_format="WAV", model_file_dir=MODEL_CACHE_DIR,
            use_native_fp16=device_fp16,
            mdx_params={'hop_length': 1024, 'segment_size': 256, 'overlap': .25,
                        'batch_size': cur_bs, 'enable_denoise': False},
            mdxc_params={'batch_size': cur_bs, 'overlap': 8},
        )
        separator.torch_device = torch.device(target_device)
        if str(target_device).startswith("cuda"):
            index = separator.torch_device.index or 0
            separator.onnx_execution_provider = [("CUDAExecutionProvider", {"device_id": index}), "CPUExecutionProvider"]
        else:
            separator.onnx_execution_provider = ["CPUExecutionProvider"]
        if cb:
            cb(f"{label}: Loading Model", 0 if pre_split_segments or plan else start_p)
        with _ROFORMER_LOAD_LOCK:
            separator.load_model(model_filename=model_filename)
        start, end = (0, 100) if pre_split_segments or plan else (start_p, end_p)
        with TqdmProgressHook(cb, start_pct=start, end_pct=end, desc_prefix=label):
            files = separator.separate(input_wav)
        paths = [name if os.path.isabs(name) else os.path.join(out_dir, name) for name in files]
        primary_tags = ["(crowd)", "(vocals)", "(speech)", "(nobgm)", "(lead)", "(noreverb)", "(nonoise)", "(dry)", "(nobleed)", "(clean)"]
        secondary_tags = ["(other)", "(instrumental)", "(bgm)", "(music)", "(reverb)", "(noise)", "(bleed)"]
        input_stem = os.path.splitext(os.path.basename(input_wav))[0]

        def normalized_label(path):
            # Match only the stem label audio-separator appends, never the source name
            # (e.g. "Song (Clean).wav" must not make every output look like a primary stem).
            name = os.path.splitext(os.path.basename(path))[0]
            if name.startswith(input_stem):
                name = name[len(input_stem):]
            return name.lower().replace(" ", "").replace("_", "").replace("-", "")
        target = next((path for path in paths if any(tag in normalized_label(path) for tag in primary_tags)), paths[0] if paths else None)
        music = next((path for path in paths if path != target and any(tag in normalized_label(path) for tag in secondary_tags)), None)
        if music is None:
            music = next((path for path in paths if path != target), None)
        for path in [target] + ([music] if want_instrumental else []):
            if not path or not os.path.isfile(path) or os.path.getsize(path) == 0:
                raise RuntimeError(f"Roformer produced a missing or empty stem: {path}")
        return target, music

    def make_roformer_on_retry(dev_target):
        def _on_retry(error):
            nonlocal effective_batch_size
            err_msg = str(error).lower()
            if "out of memory" in err_msg or "oom" in err_msg or isinstance(error, torch.cuda.OutOfMemoryError):
                current_bs = batch_sizes.get(dev_target, effective_batch_size)
                if current_bs > 1:
                    new_bs = max(1, current_bs // 2)
                    batch_sizes[dev_target] = new_bs
                    if dev_target == device_str:
                        effective_batch_size = new_bs
                    try:
                        set_gpu_batch_size(dev_target, new_bs, model_id=target_model_id)
                        print(f"{Fore.GREEN}[OK] Roformer OOM: Auto-saved safe batch size ({new_bs}) for {dev_target} ({target_model_id}) to data/nvidia.json{Style.RESET_ALL}")
                    except Exception as save_err:
                        print(f"[WARN] Could not persist Roformer lowered batch size: {save_err}")
                if torch.cuda.is_available():
                    torch.cuda.empty_cache()
        return _on_retry

    temp_segments_dir = None
    plan = plan_gpu_partitions(audio_duration, selected_devices)
    if pre_split_segments:
        split_audio_paths = pre_split_segments
        temp_segments_dir = tempfile.mkdtemp(dir="_temp")
        register_temp_directory(temp_segments_dir, "_temp")
        from concurrent.futures import ThreadPoolExecutor
        stats = GpuWorkloadStats("Roformer", temp_audio_wav_path,
            [(selected_devices[i % len(selected_devices)], get_audio_duration(path) or 0)
             for i, path in enumerate(split_audio_paths)])
        callback_lock = threading.Lock()

        def legacy_worker(item):
            gpu_index, gpu = item
            completed = []
            gpu_retry = make_roformer_on_retry(gpu)
            for index in range(gpu_index, len(split_audio_paths), len(selected_devices)):
                out_dir = os.path.join(temp_segments_dir, f"out_{index:03d}")
                os.makedirs(out_dir, exist_ok=True)
                def part_progress(step, percent):
                    with callback_lock:
                        stats.update(index, percent)
                        if progress_callback:
                            progress_callback(step, int(20 + stats.overall_progress() * .65))
                result = stats.run(index, retry_part, process_single_file,
                    split_audio_paths[index], out_dir, cb=part_progress,
                    label=f"Roformer GPU part {index + 1}/{len(split_audio_paths)} ({gpu})",
                    target_device=gpu,
                    on_retry=gpu_retry
                )
                completed.append((index, result))
            return completed

        results = [None] * len(split_audio_paths)
        with ThreadPoolExecutor(max_workers=len(selected_devices)) as executor:
            for completed in executor.map(legacy_worker, enumerate(selected_devices)):
                for index, result in completed:
                    results[index] = result
        if progress_callback:
            progress_callback("Roformer GPU parts finished; joining stems", 85)

        def join_stem(column, label):
            paths = [result[column] for result in results if result]
            if len(paths) != len(split_audio_paths) or any(not path or not os.path.isfile(path) or os.path.getsize(path) == 0 for path in paths):
                raise RuntimeError(f"Roformer produced a missing or empty {label} chunk")
            manifest = os.path.join(temp_segments_dir, f"concat_{label}.txt")
            with open(manifest, "w", encoding="utf-8") as output:
                for path in paths:
                    escaped = os.path.abspath(path).replace(chr(92), "/").replace(chr(39), chr(39) + chr(92) + chr(39) + chr(39))
                    output.write(f"file '{escaped}'\n")
            destination = os.path.join(temp_segments_dir, f"{base_audio_name_no_ext}_{label}.wav")
            tracked_run([
                FFMPEG_EXE, "-y", "-loglevel", "error", "-f", "concat", "-safe", "0",
                "-i", manifest, "-c", "copy", destination,
            ], check=True)
            return destination

        target = join_stem(0, "dialogue_sfx")
        music = join_stem(1, "music") if want_instrumental else None
        return target, music, temp_segments_dir
    elif plan:
        print(f"[Roformer] Saved GPU workload split: {[(gpu, round(length, 1)) for gpu, _, length in plan]}, batch {effective_batch_size}")
        temp_segments_dir, parts = create_gpu_parts(
            temp_audio_wav_path, plan, temp_dir_parent='_temp', context_seconds=2.0
        )
        from concurrent.futures import ThreadPoolExecutor
        stats = GpuWorkloadStats("Roformer", temp_audio_wav_path,
            [(part['device'], part['duration']) for part in parts])
        callback_lock = threading.Lock()

        def gpu_worker(item):
            gpu_index, gpu = item
            completed = []
            gpu_retry = make_roformer_on_retry(gpu)
            for index in range(gpu_index, len(parts), len(selected_devices)):
                out_dir = os.path.join(temp_segments_dir, f"out_{index:03d}")
                os.makedirs(out_dir, exist_ok=True)
                def part_progress(step, percent):
                    with callback_lock:
                        stats.update(index, percent)
                        if progress_callback:
                            progress_callback(step, int(20 + stats.overall_progress() * .65))
                result = stats.run(index, retry_part, process_single_file,
                    parts[index]['path'], out_dir, cb=part_progress,
                    label=f"Roformer GPU part {index + 1}/{len(parts)} ({gpu})",
                    target_device=gpu,
                    on_retry=gpu_retry
                )
                completed.append((index, result))
            return completed

        results = [None] * len(parts)
        with ThreadPoolExecutor(max_workers=len(selected_devices)) as executor:
            for completed in executor.map(gpu_worker, enumerate(selected_devices)):
                for index, result in completed:
                    results[index] = result
        stats.set_pipeline_step(f"Assembling & cross-fading {len(parts)} chunks")
        if progress_callback:
            progress_callback("Roformer GPU parts finished; joining stems", 85)

        target_paths = [r[0] for r in results if r]
        if len(target_paths) != len(parts) or any(not p or not os.path.isfile(p) or os.path.getsize(p) == 0 for p in target_paths):
            raise RuntimeError("Roformer produced a missing or empty dialogue_sfx chunk")

        destination_target = os.path.join(temp_segments_dir, f"{base_audio_name_no_ext}_dialogue_sfx.wav")
        join_gpu_parts(target_paths, parts, destination_target)

        destination_music = None
        if want_instrumental:
            music_paths = [r[1] for r in results if r]
            if len(music_paths) != len(parts) or any(not p or not os.path.isfile(p) or os.path.getsize(p) == 0 for p in music_paths):
                raise RuntimeError("Roformer produced a missing or empty music chunk")
            destination_music = os.path.join(temp_segments_dir, f"{base_audio_name_no_ext}_music.wav")
            join_gpu_parts(music_paths, parts, destination_music)

        return destination_target, destination_music, temp_segments_dir

    # Single file processing
    single_bs = batch_sizes.get(device_str, effective_batch_size)
    oom_retry_bs = None
    try:
        vocal_sfx_p, music_p = process_single_file(
            temp_audio_wav_path, output_base_dir,
            cb=progress_callback,
            start_p=20, end_p=85,
            label="Roformer BGM",
            target_device=device_str,
            batch_size=single_bs
        )
    except Exception as e:
        err_msg = str(e).lower()
        if ("out of memory" in err_msg or "oom" in err_msg or isinstance(e, torch.cuda.OutOfMemoryError)) and single_bs > 1:
            oom_retry_bs = max(1, single_bs // 2)
            try:
                set_gpu_batch_size(device_str, oom_retry_bs, model_id=target_model_id)
                print(f"{Fore.GREEN}[OK] Roformer OOM: Auto-saved safe batch size ({oom_retry_bs}) for {device_str} ({target_model_id}) to data/nvidia.json{Style.RESET_ALL}")
            except Exception as save_err:
                print(f"[WARN] Could not persist Roformer lowered batch size: {save_err}")
            import traceback as _tb
            _tb.clear_frames(e.__traceback__)
            e.__traceback__ = None
            e.__context__ = None
            e.__cause__ = None
        else:
            raise
    if oom_retry_bs is not None:
        gc.collect()
        if torch.cuda.is_available():
            torch.cuda.empty_cache()
        vocal_sfx_p, music_p = process_single_file(
            temp_audio_wav_path, output_base_dir,
            cb=progress_callback,
            start_p=20, end_p=85,
            label="Roformer BGM",
            target_device=device_str,
            batch_size=oom_retry_bs
        )
    return vocal_sfx_p, (music_p if want_instrumental else None), None
