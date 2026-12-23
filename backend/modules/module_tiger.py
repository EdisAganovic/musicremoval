"""
MODULE: module_tiger.py - OPTIMIZED MULTI-GPU PYTORCH CUDA TIGER-DnR ENGINE

ROLE: Accelerated Native PyTorch CUDA 3-Stem Separation (Dialogue, SFX/Foley, Music).
      Supports Multi-GPU parallel passes, configurable batch scaling, and Tensor Core optimizations.
"""
import os
import sys
import time
import tempfile
import numpy as np
import soundfile as sf
import torch
import torchaudio.transforms as T
from colorama import Fore, Style
try:
    from modules.gpu_partitioning import plan_gpu_partitions
except ImportError:
    from backend.modules.gpu_partitioning import plan_gpu_partitions

try:
    from modules.module_cuda import get_available_cuda_devices, get_gpu_batch_size
except ImportError:
    try:
        from module_cuda import get_available_cuda_devices, get_gpu_batch_size
    except ImportError:
        from backend.modules.module_cuda import get_available_cuda_devices, get_gpu_batch_size

try:
    from core.constants import DEFAULT_TIGER_TARGET, DEFAULT_TIGER_OVERLAP, DEFAULT_TIGER_BATCH_SIZE
except ImportError:
    from backend.core.constants import DEFAULT_TIGER_TARGET, DEFAULT_TIGER_OVERLAP, DEFAULT_TIGER_BATCH_SIZE

try:
    import look2hear.models
except ImportError:
    sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))
    import look2hear.models

from services.gpu_execution import serialized_gpu_job, register_cache

MODEL_CACHE_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "pretrained_models", "tiger_dnr_torch"))
_TIGER_MODEL_INSTANCES = {}
_TIGER_LOAD_LOCK = threading.Lock()

def _clear_tiger_cache():
    global _TIGER_MODEL_INSTANCES
    with _TIGER_LOAD_LOCK:
        _TIGER_MODEL_INSTANCES.clear()
    if torch.cuda.is_available():
        torch.cuda.empty_cache()

register_cache('TIGER', _clear_tiger_cache)

# Enable Tensor Core matmul acceleration on Blackwell & Ampere architectures
if torch.cuda.is_available():
    try:
        torch.set_float32_matmul_precision('high')
        torch.backends.cudnn.benchmark = True
    except Exception:
        pass


def get_tiger_model(device_str: str = None):
    """Loads and caches the PyTorch TIGER-DnR model on specified CUDA device."""
    global _TIGER_MODEL_INSTANCES
    if device_str is None:
        device_str = "cuda:0" if torch.cuda.is_available() else "cpu"

    with _TIGER_LOAD_LOCK:
        if device_str not in _TIGER_MODEL_INSTANCES:
            os.makedirs(MODEL_CACHE_DIR, exist_ok=True)
            device = torch.device(device_str)
            dev_idx = device.index if device.index is not None else 0
            gpu_name = torch.cuda.get_device_name(dev_idx) if device.type == 'cuda' else 'CPU'
            print(f"\n{Fore.CYAN}Loading PyTorch TIGER-DnR model onto {device} ({gpu_name})...{Style.RESET_ALL}")
            model = look2hear.models.TIGERDNR.from_pretrained("JusperLee/TIGER-DnR", cache_dir=MODEL_CACHE_DIR)
            model = model.to(device)
            model.eval()
            _TIGER_MODEL_INSTANCES[device_str] = (model, device)
            print(f"{Fore.GREEN}[OK] PyTorch TIGER-DnR ready on {device}.{Style.RESET_ALL}\n")

        return _TIGER_MODEL_INSTANCES[device_str]


def _run_tiger_inference(
    wav_path: str,
    tiger_target: str,
    tiger_overlap: int,
    tiger_batch_size: int,
    want_instrumental: bool,
    device_str: str,
    progress_callback=None,
):
    """Run TIGER-DnR inference on one WAV file and return raw stem tensors and metadata."""
    model, device = get_tiger_model(device_str)
    data, orig_sr = sf.read(wav_path, dtype='float32')
    TARGET_SR = 44100
    mono_data = np.mean(data, axis=1) if data.ndim > 1 else data

    wav_tensor_raw = torch.from_numpy(mono_data).float().unsqueeze(0).to(device)
    if orig_sr != TARGET_SR:
        resampler_in = T.Resample(orig_freq=orig_sr, new_freq=TARGET_SR).to(device)
        wav_44k_tensor = resampler_in(wav_tensor_raw)
    else:
        wav_44k_tensor = wav_tensor_raw

    wav_tensor = wav_44k_tensor.unsqueeze(0)
    TARGET_LEN = 12.0
    HOP_SEC = 3.0 if tiger_overlap >= 75 else 6.0
    effective_bs = max(1, int(tiger_batch_size or 8))
    BATCH_SIZE = effective_bs if device.type == 'cuda' else 1

    if device.type == 'cuda':
        torch.cuda.empty_cache()

    while True:
        try:
            with torch.inference_mode():
                with torch.autocast('cuda', dtype=torch.float16, enabled=(device.type == 'cuda')):
                    d_out, e_out, m_out = model(
                        wav_tensor,
                        target_length=TARGET_LEN,
                        hop_length=HOP_SEC,
                        batch_size=BATCH_SIZE,
                        progress_callback=progress_callback,
                        want_instrumental=want_instrumental,
                        target_stem=tiger_target,
                    )
            break
        except torch.cuda.OutOfMemoryError as oom_err:
            if BATCH_SIZE > 1:
                new_bs = max(1, BATCH_SIZE // 2)
                print(f"{Fore.RED}[WARN] CUDA OutOfMemory on {device_str} with batch_size={BATCH_SIZE}! Retrying with batch_size={new_bs} and auto-saving safe settings...{Style.RESET_ALL}")
                BATCH_SIZE = new_bs
                try:
                    try:
                        from modules.module_cuda import set_gpu_batch_size
                    except ImportError:
                        from backend.modules.module_cuda import set_gpu_batch_size
                    set_gpu_batch_size(device_str, new_bs, model_id="tiger")
                    print(f"{Fore.GREEN}[OK] Auto-saved new safe batch size ({new_bs}) for {device_str} (tiger) to data/nvidia.json{Style.RESET_ALL}")
                except Exception as save_err:
                    print(f"[WARN] Could not persist lowered batch size: {save_err}")
                torch.cuda.empty_cache()
            else:
                raise oom_err

    d_tensor = d_out.squeeze() if d_out is not None else None
    e_tensor = e_out.squeeze() if e_out is not None else None
    m_tensor = m_out.squeeze() if m_out is not None else None
    del wav_tensor, wav_44k_tensor, wav_tensor_raw, d_out, e_out, m_out
    return d_tensor, e_tensor, m_tensor, orig_sr, TARGET_SR, len(data), device


def _tensor_to_matched_numpy(tensor, orig_sr, target_sr, device, expected_frames):
    if tensor is None:
        return None
    if orig_sr != target_sr:
        resampler_out = T.Resample(orig_freq=target_sr, new_freq=orig_sr).to(device)
        tensor = resampler_out(tensor.unsqueeze(0)).squeeze(0)
    audio = tensor.to(torch.float32).cpu().numpy()
    if len(audio) < expected_frames:
        audio = np.pad(audio, (0, expected_frames - len(audio)), mode='edge' if len(audio) > 0 else 'constant')
    elif len(audio) > expected_frames:
        audio = audio[:expected_frames]
    return audio


def _separate_single_tiger_pass(
    wav_path: str,
    out_dir: str,
    base_name: str,
    tiger_target: str,
    tiger_overlap: int,
    tiger_batch_size: int,
    want_instrumental: bool,
    device_str: str,
    progress_callback = None,
    progress_prefix: str = ""
):
    """Processes a single WAV audio piece on a designated GPU."""
    d_tensor, e_tensor, m_tensor, orig_sr, target_sr, expected_frames, device = _run_tiger_inference(
        wav_path=wav_path,
        tiger_target=tiger_target,
        tiger_overlap=tiger_overlap,
        tiger_batch_size=tiger_batch_size,
        want_instrumental=want_instrumental,
        device_str=device_str,
        progress_callback=progress_callback,
    )

    if tiger_target == "dialogue":
        target_tensor = d_tensor
    elif tiger_target == "sfx":
        target_tensor = e_tensor
    elif tiger_target == "music":
        target_tensor = m_tensor
    else:  # "dialogue_sfx"
        if d_tensor is not None and e_tensor is not None:
            target_tensor = d_tensor + e_tensor
        elif d_tensor is not None:
            target_tensor = d_tensor
        elif e_tensor is not None:
            target_tensor = e_tensor
        else:
            target_tensor = m_tensor

    target_audio = _tensor_to_matched_numpy(target_tensor, orig_sr, target_sr, device, expected_frames)
    music_audio = _tensor_to_matched_numpy(m_tensor, orig_sr, target_sr, device, expected_frames) if want_instrumental else None

    target_path = os.path.join(out_dir, f"{base_name}_tiger_{tiger_target}.wav")
    sf.write(target_path, target_audio, orig_sr)

    music_path = None
    if want_instrumental and music_audio is not None:
        music_path = os.path.join(out_dir, f"{base_name}_tiger_music.wav")
        sf.write(music_path, music_audio, orig_sr)

    if not os.path.exists(target_path) or os.path.getsize(target_path) == 0:
        raise RuntimeError(f"TIGER target stem missing or empty: {target_path}")
    if want_instrumental and (not music_path or not os.path.exists(music_path) or os.path.getsize(music_path) == 0):
        raise RuntimeError(f"TIGER instrumental stem missing or empty: {music_path}")

    del d_tensor, e_tensor, m_tensor, target_tensor
    if torch.cuda.is_available():
        torch.cuda.empty_cache()

    return target_path, music_path


def _separate_single_tiger_all_stems(
    wav_path: str,
    out_dir: str,
    base_name: str,
    tiger_overlap: int,
    tiger_batch_size: int,
    device_str: str,
    progress_callback=None,
):
    """Run one TIGER-DnR pass extracting dialogue, sfx, and music simultaneously."""
    d_tensor, e_tensor, m_tensor, orig_sr, target_sr, expected_frames, device = _run_tiger_inference(
        wav_path=wav_path,
        tiger_target="dialogue_sfx",
        tiger_overlap=tiger_overlap,
        tiger_batch_size=tiger_batch_size,
        want_instrumental=True,
        device_str=device_str,
        progress_callback=progress_callback,
    )

    stem_tensors = {"dialogue": d_tensor, "sfx": e_tensor, "music": m_tensor}
    stem_paths = {}
    for stem_name, tensor in stem_tensors.items():
        audio = _tensor_to_matched_numpy(tensor, orig_sr, target_sr, device, expected_frames)
        if audio is None:
            raise RuntimeError(f"TIGER produced missing '{stem_name}' tensor")
        out_path = os.path.join(out_dir, f"{base_name}_tiger_{stem_name}.wav")
        sf.write(out_path, audio, orig_sr)
        if not os.path.exists(out_path) or os.path.getsize(out_path) == 0:
            raise RuntimeError(f"TIGER stem missing or empty: {out_path}")
        stem_paths[stem_name] = out_path

    del d_tensor, e_tensor, m_tensor
    if torch.cuda.is_available():
        torch.cuda.empty_cache()

    return stem_paths


@serialized_gpu_job('TIGER')
def separate_with_tiger(
    temp_audio_wav_path: str,
    output_base_dir: str,
    base_audio_name_no_ext: str,
    tiger_target: str = DEFAULT_TIGER_TARGET,
    tiger_overlap: int = DEFAULT_TIGER_OVERLAP,
    tiger_batch_size: int = DEFAULT_TIGER_BATCH_SIZE,
    progress_callback = None,
    want_instrumental: bool = False,
    device_str: str = None
):
    """
    Separates Dialogue, Sound Effects (SFX), and Music using Tensor Core accelerated PyTorch CUDA.
    Supports Dual-GPU parallel segment execution and configurable sliding-window batch sizes.
    """
    from concurrent.futures import ThreadPoolExecutor, as_completed
    try:
        from modules.module_ffmpeg import split_audio_into_segments, FFMPEG_EXE, tracked_run
    except ImportError:
        try:
            from module_ffmpeg import split_audio_into_segments, FFMPEG_EXE, tracked_run
        except ImportError:
            from backend.modules.module_ffmpeg import split_audio_into_segments, FFMPEG_EXE, tracked_run

    available_devices = get_available_cuda_devices()
    selected_devices = [device_str] if device_str else available_devices
    batch_sizes = {
        gpu: get_gpu_batch_size(gpu, default=tiger_batch_size, model_id="tiger")
        for gpu in selected_devices
    }

    data_info = sf.info(temp_audio_wav_path)
    total_duration = data_info.duration
    orig_sr = data_info.samplerate

    os.makedirs(output_base_dir, exist_ok=True)
    os.makedirs("_temp", exist_ok=True)
    temp_tiger_dir = tempfile.mkdtemp(dir="_temp")
    from services.gpu_execution import register_temp_directory
    register_temp_directory(temp_tiger_dir, "_temp")

    plan = plan_gpu_partitions(total_duration, selected_devices)
    if plan:
        import queue
        import threading
        from concurrent.futures import ThreadPoolExecutor
        from modules.gpu_audio_parts import create_gpu_parts, join_gpu_parts
        from services.gpu_execution import retry_part
        from services.gpu_workload_stats import GpuWorkloadStats

        print(f"\n{Fore.CYAN}--- TIGER-DnR: saved GPU workload split ---{Style.RESET_ALL}")
        _, parts = create_gpu_parts(
            temp_audio_wav_path, plan, temp_dir_parent=temp_tiger_dir, context_seconds=2.0
        )
        for index, part in enumerate(parts):
            print(f"[TIGER] {part['device']}: chunk {index + 1}, {part['duration']:.1f}s (GPU workload)")

        results = [None] * len(parts)
        stats = GpuWorkloadStats(
            f"TIGER ({tiger_target})",
            temp_audio_wav_path,
            [(part['device'], part['duration']) for part in parts]
        )
        gpu_queues = {gpu: queue.Queue() for gpu in selected_devices}
        for index, part in enumerate(parts):
            gpu_queues[part['device']].put((index, part))

        progress_lock = threading.Lock()
        active_chunks = {}

        def report_overall_progress():
            if not progress_callback:
                return
            with progress_lock:
                completed_count = sum(1 for r in results if r is not None)
                total_segs = len(parts)
                active_desc = []
                for g_dev, info in sorted(active_chunks.items()):
                    s_num = info.get('seg_idx', 0) + 1
                    s_step = info.get('step', 'Inferring')
                    active_desc.append(f"[{g_dev} Chunk {s_num}/{total_segs} ({s_step})]")

                active_str = " | ".join(active_desc)
                overall_pct = int(30 + (completed_count / total_segs) * 60)
                msg = f"TIGER-DnR Multi-GPU [{completed_count}/{total_segs} Chunks Done] - {active_str}"
                progress_callback(msg, overall_pct)

        def gpu_worker(assigned_gpu):
            gpu_bs = batch_sizes[assigned_gpu]
            tasks_queue = gpu_queues[assigned_gpu]
            print(f"{Fore.CYAN}[TIGER Engine] Worker started on {assigned_gpu} with configured Batch Size: {gpu_bs}{Style.RESET_ALL}")

            while not tasks_queue.empty():
                try:
                    idx, part = tasks_queue.get_nowait()
                except queue.Empty:
                    break

                seg_base = f"{base_audio_name_no_ext}_part_{idx:03d}"
                seg_out_dir = os.path.join(temp_tiger_dir, f"out_{idx:03d}")
                os.makedirs(seg_out_dir, exist_ok=True)

                with progress_lock:
                    active_chunks[assigned_gpu] = {'seg_idx': idx, 'step': f'BS:{gpu_bs}', 'pct': 0}
                stats.update(idx, 0, step=f"BS:{gpu_bs}")
                report_overall_progress()

                def chunk_progress_handler(step_text, sub_pct=0):
                    short_step = step_text.replace("TIGER-DnR: ", "").replace("Dialogue", "Dia").replace("Sound Effects", "SFX").replace("Music Score", "BGM")
                    stats.update(idx, (sub_pct - 30) * 100 / 60, step=short_step)
                    with progress_lock:
                        active_chunks[assigned_gpu] = {'seg_idx': idx, 'step': short_step, 'pct': sub_pct}
                    report_overall_progress()

                def infer_current_part():
                    print(f"[TIGER Multi-GPU] Processing segment {idx+1}/{len(parts)} on {assigned_gpu} (Batch Size: {gpu_bs})...")
                    t_path, m_path = _separate_single_tiger_pass(
                        wav_path=part['path'],
                        out_dir=seg_out_dir,
                        base_name=seg_base,
                        tiger_target=tiger_target,
                        tiger_overlap=tiger_overlap,
                        tiger_batch_size=gpu_bs,
                        want_instrumental=want_instrumental,
                        device_str=assigned_gpu,
                        progress_callback=chunk_progress_handler
                    )
                    if not t_path or not os.path.exists(t_path) or os.path.getsize(t_path) == 0:
                        raise RuntimeError(f"TIGER target stem missing or empty: {t_path}")
                    if want_instrumental and (not m_path or not os.path.exists(m_path) or os.path.getsize(m_path) == 0):
                        raise RuntimeError(f"TIGER instrumental stem missing or empty: {m_path}")
                    return t_path, m_path

                res = stats.run(idx, retry_part, infer_current_part)
                results[idx] = res
                tasks_queue.task_done()

                with progress_lock:
                    active_chunks[assigned_gpu] = {'seg_idx': idx, 'step': 'Done', 'pct': 100}
                report_overall_progress()

        with ThreadPoolExecutor(max_workers=len(selected_devices)) as executor:
            list(executor.map(gpu_worker, selected_devices))

        with progress_lock:
            active_chunks.clear()
        stats.set_pipeline_step(f"Assembling & cross-fading {len(parts)} chunks")
        if progress_callback:
            progress_callback(f"TIGER-DnR Multi-GPU: Assembling {len(parts)} chunks...", 90)

        target_segments = [r[0] for r in results if r]
        if len(target_segments) != len(parts) or any(not p or not os.path.isfile(p) or os.path.getsize(p) == 0 for p in target_segments):
            raise RuntimeError("TIGER produced missing or empty target part output")

        final_target_path = os.path.join(temp_tiger_dir, f"{base_audio_name_no_ext}_tiger_{tiger_target}.wav")
        join_gpu_parts(target_segments, parts, final_target_path)

        final_music_path = None
        if want_instrumental:
            music_segments = [r[1] for r in results if r]
            if len(music_segments) != len(parts) or any(not p or not os.path.isfile(p) or os.path.getsize(p) == 0 for p in music_segments):
                raise RuntimeError("TIGER produced missing or empty music part output")
            final_music_path = os.path.join(temp_tiger_dir, f"{base_audio_name_no_ext}_tiger_music.wav")
            join_gpu_parts(music_segments, parts, final_music_path)

        print(f"\n{Fore.GREEN}[OK] TIGER-DnR GPU parts finished & assembled successfully!{Style.RESET_ALL}\n")
        return final_target_path, final_music_path, temp_tiger_dir

    # One selected GPU (or CPU) processes the whole file with internal inference windows.
    target_device = device_str or (selected_devices[0] if selected_devices else ("cuda:0" if torch.cuda.is_available() else "cpu"))
    tiger_batch_size = batch_sizes.get(target_device, get_gpu_batch_size(target_device, default=tiger_batch_size, model_id="tiger"))
    print(f"\n{Fore.CYAN}--- Separating with High-Speed PyTorch CUDA TIGER-DnR Engine on {target_device} ---{Style.RESET_ALL}")
    print(f"Target Stem Mode: {tiger_target.upper()} | Overlap Window: {tiger_overlap}% | Batch Size: {tiger_batch_size}")
    
    target_path, music_path = _separate_single_tiger_pass(
        wav_path=temp_audio_wav_path,
        out_dir=temp_tiger_dir,
        base_name=base_audio_name_no_ext,
        tiger_target=tiger_target,
        tiger_overlap=tiger_overlap,
        tiger_batch_size=tiger_batch_size,
        want_instrumental=want_instrumental,
        device_str=target_device,
        progress_callback=progress_callback
    )
    return target_path, music_path, temp_tiger_dir


@serialized_gpu_job('TIGER')
def separate_tiger_stems(
    temp_audio_wav_path: str,
    output_base_dir: str,
    base_audio_name_no_ext: str,
    tiger_overlap: int = DEFAULT_TIGER_OVERLAP,
    tiger_batch_size: int = DEFAULT_TIGER_BATCH_SIZE,
    progress_callback=None,
    device_str: str = None,
):
    """
    Separates Dialogue, Sound Effects (SFX), and Music as individual WAV stems in one pass per chunk.

    Returns:
        tuple: (dict[stem_name, wav_path], temp_tiger_dir)
    """
    available_devices = get_available_cuda_devices()
    selected_devices = [device_str] if device_str else available_devices
    batch_sizes = {
        gpu: get_gpu_batch_size(gpu, default=tiger_batch_size, model_id="tiger")
        for gpu in selected_devices
    }

    data_info = sf.info(temp_audio_wav_path)
    total_duration = data_info.duration

    os.makedirs(output_base_dir, exist_ok=True)
    os.makedirs("_temp", exist_ok=True)
    temp_tiger_dir = tempfile.mkdtemp(dir="_temp")
    from services.gpu_execution import register_temp_directory
    register_temp_directory(temp_tiger_dir, "_temp")

    plan = plan_gpu_partitions(total_duration, selected_devices)
    if plan:
        import queue
        import threading
        from concurrent.futures import ThreadPoolExecutor
        from modules.gpu_audio_parts import create_gpu_parts, join_gpu_parts
        from services.gpu_execution import retry_part
        from services.gpu_workload_stats import GpuWorkloadStats

        print(f"\n{Fore.CYAN}--- TIGER-DnR Stems: saved GPU workload split ---{Style.RESET_ALL}")
        _, parts = create_gpu_parts(
            temp_audio_wav_path, plan, temp_dir_parent=temp_tiger_dir, context_seconds=2.0
        )

        results = [None] * len(parts)
        stats = GpuWorkloadStats(
            "TIGER (stems)",
            temp_audio_wav_path,
            [(part['device'], part['duration']) for part in parts],
        )
        gpu_queues = {gpu: queue.Queue() for gpu in selected_devices}
        for index, part in enumerate(parts):
            gpu_queues[part['device']].put((index, part))

        progress_lock = threading.Lock()
        active_chunks = {}

        def report_overall_progress():
            if not progress_callback:
                return
            with progress_lock:
                completed_count = sum(1 for r in results if r is not None)
                total_segs = len(parts)
                active_desc = [
                    f"[{g_dev} Chunk {info.get('seg_idx', 0) + 1}/{total_segs} ({info.get('step', 'Inferring')})]"
                    for g_dev, info in sorted(active_chunks.items())
                ]
                overall_pct = int(30 + (completed_count / total_segs) * 60)
                progress_callback(
                    f"TIGER-DnR Stems [{completed_count}/{total_segs} Chunks Done] - {' | '.join(active_desc)}",
                    overall_pct,
                )

        def gpu_worker(assigned_gpu):
            gpu_bs = batch_sizes[assigned_gpu]
            tasks_queue = gpu_queues[assigned_gpu]
            while not tasks_queue.empty():
                try:
                    idx, part = tasks_queue.get_nowait()
                except queue.Empty:
                    break
                seg_base = f"{base_audio_name_no_ext}_part_{idx:03d}"
                seg_out_dir = os.path.join(temp_tiger_dir, f"out_{idx:03d}")
                os.makedirs(seg_out_dir, exist_ok=True)
                with progress_lock:
                    active_chunks[assigned_gpu] = {'seg_idx': idx, 'step': f'BS:{gpu_bs}', 'pct': 0}
                stats.update(idx, 0, step=f"BS:{gpu_bs}")
                report_overall_progress()

                def chunk_progress_handler(step_text, sub_pct=0):
                    short_step = step_text.replace("TIGER-DnR: ", "").replace("Dialogue", "Dia").replace("Sound Effects", "SFX").replace("Music Score", "BGM")
                    stats.update(idx, (sub_pct - 30) * 100 / 60, step=short_step)
                    with progress_lock:
                        active_chunks[assigned_gpu] = {'seg_idx': idx, 'step': short_step, 'pct': sub_pct}
                    report_overall_progress()

                results[idx] = stats.run(
                    idx, retry_part, _separate_single_tiger_all_stems,
                    wav_path=part['path'],
                    out_dir=seg_out_dir,
                    base_name=seg_base,
                    tiger_overlap=tiger_overlap,
                    tiger_batch_size=gpu_bs,
                    device_str=assigned_gpu,
                    progress_callback=chunk_progress_handler,
                )
                tasks_queue.task_done()
                with progress_lock:
                    active_chunks[assigned_gpu] = {'seg_idx': idx, 'step': 'Done', 'pct': 100}
                report_overall_progress()

        with ThreadPoolExecutor(max_workers=len(selected_devices)) as executor:
            list(executor.map(gpu_worker, selected_devices))

        with progress_lock:
            active_chunks.clear()
        stats.set_pipeline_step(f"Assembling & cross-fading {len(parts)} chunks")
        if progress_callback:
            progress_callback(f"TIGER-DnR Stems: Assembling {len(parts)} chunks...", 90)

        stem_paths = {}
        for stem_name in ("dialogue", "sfx", "music"):
            seg_paths = [r[stem_name] for r in results if r and r.get(stem_name)]
            if len(seg_paths) != len(parts) or any(not p or not os.path.isfile(p) or os.path.getsize(p) == 0 for p in seg_paths):
                raise RuntimeError(f"TIGER produced missing or empty {stem_name} part output")
            final_stem_path = os.path.join(temp_tiger_dir, f"{base_audio_name_no_ext}_tiger_{stem_name}.wav")
            join_gpu_parts(seg_paths, parts, final_stem_path)
            stem_paths[stem_name] = final_stem_path
        return stem_paths, temp_tiger_dir

    target_device = device_str or (selected_devices[0] if selected_devices else ("cuda:0" if torch.cuda.is_available() else "cpu"))
    effective_bs = batch_sizes.get(target_device, get_gpu_batch_size(target_device, default=tiger_batch_size, model_id="tiger"))
    print(f"\n{Fore.CYAN}--- Separating TIGER-DnR Stems on {target_device} (Overlap: {tiger_overlap}%, Batch: {effective_bs}) ---{Style.RESET_ALL}")
    stem_paths = _separate_single_tiger_all_stems(
        wav_path=temp_audio_wav_path,
        out_dir=temp_tiger_dir,
        base_name=base_audio_name_no_ext,
        tiger_overlap=tiger_overlap,
        tiger_batch_size=effective_bs,
        device_str=target_device,
        progress_callback=progress_callback,
    )
    return stem_paths, temp_tiger_dir
