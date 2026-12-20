"""
MODULE: module_cuda.py - MULTI-GPU/CUDA DETECTION & HARDWARE PROFILING

ROLE: Checks PyTorch CUDA availability, profiles all installed GPUs, manages device assignment,
      and saves hardware configurations to data/nvidia.json.
"""
import os
import json
import subprocess
import threading
import time
from contextlib import contextmanager
from copy import deepcopy
from functools import wraps
from colorama import Fore, Style

NVIDIA_CONFIG_PATH = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "data", "nvidia.json"))
_CONFIG_LOCK = threading.RLock()
_INVOCATION_OVERRIDES = []


def _write_config(config):
    """Atomically persist nvidia.json so a crash never leaves truncated settings."""
    tmp_path = NVIDIA_CONFIG_PATH + ".tmp"
    with open(tmp_path, "w", encoding="utf-8") as f:
        json.dump(config, f, indent=2)
    os.replace(tmp_path, NVIDIA_CONFIG_PATH)


def _locked(function):
    @wraps(function)
    def call(*args, **kwargs):
        with _CONFIG_LOCK:
            return function(*args, **kwargs)
    return call


def _with_load_defaults(config):
    devices = config.get("devices", [])
    if not devices:
        return config
    saved = [d.get("load_percent") for d in devices]
    if all(isinstance(v, (int, float)) and 0 < v <= 100 for v in saved) and abs(sum(saved) - 100) < .01:
        return config
    weights = [max(1, d.get("vram_gb", 1)) for d in devices]
    # Round the dual-GPU recommendation to an easy-to-adjust five percent step.
    if len(devices) == 2:
        first = min(95, max(5, round(weights[0] / sum(weights) * 20) * 5))
        percentages = [first, 100 - first]
    else:
        percentages = [100 * weight / sum(weights) for weight in weights]
    for device, percentage in zip(devices, percentages):
        device["load_percent"] = percentage
    return config


def determine_nvenc_capabilities(gpu_name: str, vram_gb: float) -> dict:
    """
    Infers NVENC hardware capabilities, dual-engine presence, and optimal parallel chunk count.
    """
    name = (gpu_name or "").upper()

    # Cards with Dual NVENC hardware engines
    dual_nvenc_models = [
        "4070 TI", "4080", "4090", "5070 TI", "5080", "5090",
        "L40", "6000 ADA", "5000 ADA", "4500 ADA", "4000 ADA"
    ]
    # Workstation cards with Triple NVENC hardware engines
    triple_nvenc_models = [
        "RTX 6000 ADA", "L40S"
    ]

    if any(m in name for m in triple_nvenc_models):
        nvenc_count = 3
        optimal_chunks = 6
    elif any(m in name for m in dual_nvenc_models):
        nvenc_count = 2
        optimal_chunks = 4
    elif "RTX" in name or "GTX" in name or "QUADRO" in name or "TESLA" in name:
        # Standard Single NVENC Engine
        nvenc_count = 1
        optimal_chunks = 2 if vram_gb >= 6.0 else 1
    else:
        nvenc_count = 1
        optimal_chunks = 2 if vram_gb >= 6.0 else 1

    # AV1 Hardware Encode Support (Ada Lovelace 40-series & Blackwell 50-series)
    av1_support = any(gen in name for gen in ["RTX 40", "RTX 50", "ADA", "BLACKWELL", "L4", "L40"])

    return {
        "gpu_name": gpu_name,
        "vram_gb": round(vram_gb, 2),
        "nvenc_engines": nvenc_count,
        "optimal_chunks": optimal_chunks,
        "max_concurrent_sessions": 5,
        "supports_av1_nvenc": av1_support,
        "supports_hevc_nvenc": True,
        "supports_h264_nvenc": True,
        "recommended_preset": "p4",
        "recommended_tune": "hq",
        "batch_size": 4,
        "model_batch_sizes": {}
    }


def _apply_invocation_overrides(cfg: dict) -> dict:
    """Applies active invocation-local GPU/batch/split overrides without mutating disk config."""
    if not _INVOCATION_OVERRIDES:
        return cfg

    override = _INVOCATION_OVERRIDES[-1]
    out = deepcopy(cfg)

    if override.get("force_cpu"):
        out["cuda_available"] = False
        out["gpu_name"] = "CPU"
        out["vram_gb"] = 0.0
        out["device_count"] = 0
        out["devices"] = []
        out["nvenc_engines"] = 0
        out["optimal_chunks"] = 1
        out["supports_av1_nvenc"] = False
        out["supports_hevc_nvenc"] = False
        out["supports_h264_nvenc"] = False
        return out

    devices = list(out.get("devices", []))
    by_dev = {d.get("device_str", f"cuda:{d.get('id')}"): d for d in devices}

    selected_order = override.get("devices")
    if selected_order is not None:
        selected = []
        for dev_str in selected_order:
            if dev_str not in by_dev:
                avail = ", ".join(sorted(by_dev.keys())) or "none"
                raise ValueError(f"Requested GPU '{dev_str}' is unavailable. Detected CUDA devices: {avail}")
            selected.append(by_dev[dev_str])
        devices = selected
        out["devices"] = devices
        out["device_count"] = len(devices)
        out["cuda_available"] = bool(devices)

    load_split = override.get("load_split")
    if load_split is not None and devices:
        for d in devices:
            dev_str = d.get("device_str", f"cuda:{d.get('id')}")
            if dev_str in load_split:
                d["load_percent"] = float(load_split[dev_str])
    elif selected_order is not None and devices:
        weights = [max(0.0, float(d.get("load_percent") or d.get("vram_gb") or 1.0)) for d in devices]
        total_w = sum(weights)
        if total_w <= 0:
            weights = [1.0] * len(devices)
            total_w = float(len(devices))
        for d, w in zip(devices, weights):
            d["load_percent"] = (w / total_w) * 100.0

    batch_overrides = override.get("batch_sizes") or {}
    model_batch_overrides = override.get("model_batch_sizes") or {}
    for d in devices:
        dev_str = d.get("device_str", f"cuda:{d.get('id')}")
        if dev_str in batch_overrides:
            bs_val = max(1, int(batch_overrides[dev_str]))
            d["batch_size"] = bs_val
            # Ensure model-specific lookups also respect explicit per-GPU CLI batch override.
            m_sizes = d.setdefault("model_batch_sizes", {})
            for m_key in list(m_sizes.keys()):
                m_sizes[m_key] = bs_val
        if dev_str in model_batch_overrides:
            m_sizes = d.setdefault("model_batch_sizes", {})
            for m_id, bs_val in model_batch_overrides[dev_str].items():
                m_sizes[str(m_id)] = max(1, int(bs_val))

    if devices:
        primary = devices[0]
        for field in (
            "gpu_name", "vram_gb", "nvenc_engines", "optimal_chunks",
            "supports_av1_nvenc", "supports_hevc_nvenc", "supports_h264_nvenc", "batch_size"
        ):
            if field in primary:
                out[field] = primary[field]

    return out


def invocation_gpu_overrides(devices=None, load_split=None, batch_sizes=None, model_batch_sizes=None, force_cpu=False):
    """
    Context manager that applies invocation-local GPU, workload split, and batch size overrides
    without modifying data/nvidia.json on disk.
    """
    @contextmanager
    def _ctx():
        frame = {
            "force_cpu": bool(force_cpu),
            "devices": list(devices) if devices is not None else None,
            "load_split": dict(load_split) if load_split is not None else None,
            "batch_sizes": {str(k): max(1, int(v)) for k, v in batch_sizes.items()} if batch_sizes is not None else None,
            "model_batch_sizes": {
                str(dev): {str(mid): max(1, int(bs)) for mid, bs in m_map.items()}
                for dev, m_map in model_batch_sizes.items()
            } if model_batch_sizes is not None else None,
        }
        with _CONFIG_LOCK:
            _INVOCATION_OVERRIDES.append(frame)
        try:
            yield frame
        finally:
            with _CONFIG_LOCK:
                if _INVOCATION_OVERRIDES and _INVOCATION_OVERRIDES[-1] is frame:
                    _INVOCATION_OVERRIDES.pop()
                elif frame in _INVOCATION_OVERRIDES:
                    _INVOCATION_OVERRIDES.remove(frame)

    return _ctx()


def _detect_and_save_real_nvidia_info() -> dict:
    """
    Detects all active NVIDIA GPU details (multi-GPU aware) and writes them to data/nvidia.json.
    """
    # Hardware refreshes run before separation. Keep user settings instead of
    # replacing them with the defaults returned by hardware profiling.
    saved_devices = []
    saved_history = {}
    try:
        with open(NVIDIA_CONFIG_PATH, "r", encoding="utf-8") as f:
            raw = json.load(f)
            saved_devices = raw.get("devices", [])
            saved_history = raw.get("benchmark_history", {})
    except (OSError, ValueError, AttributeError):
        pass

    info = {
        "cuda_available": False,
        "gpu_name": "Unknown",
        "vram_gb": 0.0,
        "cuda_version": None,
        "device_count": 0,
        "devices": [],
        "nvenc_engines": 1,
        "optimal_chunks": 2,
        "max_concurrent_sessions": 5,
        "supports_av1_nvenc": False,
        "supports_hevc_nvenc": False,
        "supports_h264_nvenc": False,
        "recommended_preset": "p4",
        "recommended_tune": "hq",
        "benchmark_history": saved_history if isinstance(saved_history, dict) else {}
    }

    try:
        import torch
        if torch.cuda.is_available():
            dev_count = torch.cuda.device_count()
            devices = []
            for i in range(dev_count):
                props = torch.cuda.get_device_properties(i)
                gpu_name = props.name
                vram_gb = props.total_memory / (1024 ** 3)
                caps = determine_nvenc_capabilities(gpu_name, vram_gb)
                caps["id"] = i
                caps["device_str"] = f"cuda:{i}"
                caps["compute_capability"] = f"{props.major}.{props.minor}"
                devices.append(caps)

            if devices:
                # Primary GPU (GPU 0) is default anchor
                primary = devices[0]
                info.update(primary)
                info["devices"] = devices
                info["device_count"] = dev_count
                info["cuda_available"] = True
                info["cuda_version"] = str(torch.version.cuda)
    except Exception:
        # Fallback to nvidia-smi if torch not loaded
        try:
            res = subprocess.run(
                ["nvidia-smi", "--query-gpu=index,gpu_name,memory.total", "--format=csv,noheader,nounits"],
                capture_output=True, text=True, check=True
            )
            lines = res.stdout.strip().splitlines()
            devices = []
            for line in lines:
                parts = line.split(",")
                if len(parts) >= 3:
                    idx = int(parts[0].strip())
                    gpu_name = parts[1].strip()
                    vram_gb = float(parts[2].strip()) / 1024.0
                    caps = determine_nvenc_capabilities(gpu_name, vram_gb)
                    caps["id"] = idx
                    caps["device_str"] = f"cuda:{idx}"
                    devices.append(caps)
            if devices:
                info.update(devices[0])
                info["devices"] = devices
                info["device_count"] = len(devices)
                info["cuda_available"] = True
        except Exception:
            pass

    for device in info["devices"]:
        device.setdefault("model_batch_sizes", {})
        for saved in saved_devices:
            saved_device_str = saved.get("device_str", f"cuda:{saved.get('id')}")
            saved_gpu_name = saved.get("gpu_name")
            if saved_device_str == device["device_str"] and (not saved_gpu_name or saved_gpu_name == device.get("gpu_name")):
                try:
                    device["batch_size"] = max(1, int(saved["batch_size"]))
                except (KeyError, TypeError, ValueError):
                    pass
                device["load_percent"] = saved.get("load_percent")
                if isinstance(saved.get("model_batch_sizes"), dict):
                    clean_mbs = {}
                    for m_id, bs in saved["model_batch_sizes"].items():
                        try:
                            clean_mbs[str(m_id)] = max(1, int(bs))
                        except (ValueError, TypeError):
                            pass
                    device["model_batch_sizes"] = clean_mbs
                break
    if info["devices"]:
        info["batch_size"] = info["devices"][0]["batch_size"]

    _with_load_defaults(info)
    try:
        os.makedirs(os.path.dirname(NVIDIA_CONFIG_PATH), exist_ok=True)
        _write_config(info)
    except Exception as e:
        print(f"{Fore.YELLOW}Warning: Could not save nvidia.json: {e}{Style.RESET_ALL}")

    return info


@_locked
def detect_and_save_nvidia_info() -> dict:
    """
    Detects all active NVIDIA GPU details (multi-GPU aware) and writes them to data/nvidia.json.
    Returns an invocation-overridden view when CLI invocation overrides are active.
    """
    info = _detect_and_save_real_nvidia_info()
    return _apply_invocation_overrides(info)


@_locked
def get_real_nvidia_config() -> dict:
    """
    Reads cached nvidia.json or detects on the fly if missing, ignoring invocation overrides.
    """
    if os.path.exists(NVIDIA_CONFIG_PATH):
        try:
            with open(NVIDIA_CONFIG_PATH, "r", encoding="utf-8") as f:
                cfg = json.load(f)
                if not isinstance(cfg.get("benchmark_history"), dict):
                    cfg["benchmark_history"] = {}
                for d in cfg.get("devices", []):
                    if not isinstance(d.get("model_batch_sizes"), dict):
                        d["model_batch_sizes"] = {}
                return _with_load_defaults(cfg)
        except Exception:
            pass
    return _detect_and_save_real_nvidia_info()


@_locked
def get_nvidia_config() -> dict:
    """
    Reads cached nvidia.json or detects on the fly if missing, applying any active
    invocation-local GPU overrides.
    """
    cfg = get_real_nvidia_config()
    return _apply_invocation_overrides(cfg)


def get_gpu_batch_size(device_str: str, default: int = 4, model_id: str = None) -> int:
    """
    Returns configured batch size for a given device string (e.g. 'cuda:0' or 'cuda:1').
    Respects active invocation-local overrides first, then device model_batch_sizes, then legacy batch_size.
    """
    with _CONFIG_LOCK:
        if _INVOCATION_OVERRIDES:
            override = _INVOCATION_OVERRIDES[-1]
            m_ov = (override.get("model_batch_sizes") or {}).get(device_str)
            if model_id and isinstance(m_ov, dict) and str(model_id) in m_ov:
                return max(1, int(m_ov[str(model_id)]))
            b_ov = (override.get("batch_sizes") or {}).get(device_str)
            if b_ov is not None:
                return max(1, int(b_ov))

    cfg = get_nvidia_config()
    for d in cfg.get("devices", []):
        if d.get("device_str") == device_str or f"cuda:{d.get('id')}" == device_str:
            if model_id:
                m_sizes = d.get("model_batch_sizes", {})
                if isinstance(m_sizes, dict) and str(model_id) in m_sizes:
                    try:
                        return max(1, int(m_sizes[str(model_id)]))
                    except (TypeError, ValueError):
                        pass
            return int(d.get("batch_size") or default)
    return default


@_locked
def set_gpu_batch_size(device_str: str, batch_size: int, model_id: str = None) -> dict:
    """
    Updates and persists batch size for a given GPU device in data/nvidia.json.
    When an invocation-local override is active, updates ONLY the active override in memory.
    When model_id is provided, updates ONLY model_batch_sizes for that model_id.
    """
    valid_batch = max(1, int(batch_size))
    if _INVOCATION_OVERRIDES:
        override = _INVOCATION_OVERRIDES[-1]
        if model_id:
            m_ov = override.get("model_batch_sizes")
            if m_ov is None:
                m_ov = {}
                override["model_batch_sizes"] = m_ov
            m_ov.setdefault(str(device_str), {})[str(model_id)] = valid_batch
        else:
            b_ov = override.get("batch_sizes")
            if b_ov is None:
                b_ov = {}
                override["batch_sizes"] = b_ov
            b_ov[str(device_str)] = valid_batch
        return get_nvidia_config()

    cfg = get_nvidia_config()
    updated = False
    for d in cfg.get("devices", []):
        if d.get("device_str") == device_str or f"cuda:{d.get('id')}" == device_str:
            if model_id:
                if not isinstance(d.get("model_batch_sizes"), dict):
                    d["model_batch_sizes"] = {}
                d["model_batch_sizes"][str(model_id)] = valid_batch
                updated = True
            else:
                d["batch_size"] = valid_batch
                updated = True
    if updated:
        if not model_id and cfg.get("devices"):
            cfg["batch_size"] = cfg["devices"][0]["batch_size"]
        _write_config(cfg)
    return cfg


@_locked
def record_benchmark_result(result: dict) -> dict:
    """
    Persists benchmark result in nvidia.json top-level benchmark_history:
    {model_id: [result newest first, capped 10]}.
    Every result contains: model_id, timestamp, device_results, optimal_split.
    """
    model_id = str(result.get("model_id") or "tiger")
    cfg = get_real_nvidia_config()
    history = cfg.setdefault("benchmark_history", {})
    if not isinstance(history, dict):
        history = {}
        cfg["benchmark_history"] = history
    model_history = history.setdefault(model_id, [])
    if not isinstance(model_history, list):
        model_history = []
        history[model_id] = model_history

    entry = {
        "model_id": model_id,
        "timestamp": result.get("timestamp", time.time()),
        "device_results": result.get("device_results", {}),
        "optimal_split": result.get("optimal_split", {}),
        "test_duration_seconds": result.get("test_duration_seconds", 0)
    }
    model_history.insert(0, entry)
    history[model_id] = model_history[:10]

    _write_config(cfg)
    return cfg


def get_benchmark_history(model_id: str = None) -> dict:
    """
    Returns top-level benchmark_history map or for a specific model_id.
    """
    cfg = get_real_nvidia_config()
    history = cfg.get("benchmark_history", {})
    if not isinstance(history, dict):
        return {}
    if model_id:
        return {model_id: history.get(str(model_id), [])}
    return history


@_locked
def set_gpu_load_split(load_split: dict) -> dict:
    """Save one complete split so all percentages change together."""
    cfg = get_real_nvidia_config()
    devices = cfg.get("devices", [])
    keys = {d.get("device_str", f"cuda:{d.get('id')}") for d in devices}
    if not devices or not isinstance(load_split, dict) or set(load_split) != keys:
        raise ValueError("Provide a workload percentage for every available GPU")
    if any(isinstance(v, bool) or not isinstance(v, (int, float)) or not 0 < v <= 100 for v in load_split.values()):
        raise ValueError("Each GPU workload must be greater than 0 and at most 100 percent")
    if abs(sum(load_split.values()) - 100) > .001:
        raise ValueError("GPU workload percentages must total 100")
    for d in devices:
        d["load_percent"] = load_split[d.get("device_str", f"cuda:{d.get('id')}")]
    _write_config(cfg)
    return cfg


def get_available_cuda_devices() -> list:
    """
    Returns list of CUDA device strings available (e.g. ['cuda:0', 'cuda:1']).
    Falls back to ['cpu'] if CUDA is unavailable.
    """
    cfg = get_nvidia_config()
    devices = cfg.get("devices", [])
    if devices:
        return [d.get("device_str", f"cuda:{d.get('id', 0)}") for d in devices]
    if cfg.get("cuda_available"):
        return ["cuda:0"]
    return ["cpu"]


def get_optimal_nvenc_chunks(default: int = 4) -> int:
    """
    Returns the recommended parallel chunk count for the active NVIDIA GPU(s).
    """
    cfg = get_nvidia_config()
    devices = cfg.get("devices", [])
    if len(devices) > 1:
        # Sum optimal chunks across GPUs for combined super-keyframe export
        total = sum(d.get("optimal_chunks", 2) for d in devices)
        return min(total, 8)
    return cfg.get("optimal_chunks", default)


def check_gpu_cuda_support():
    """
    Checks for PyTorch CUDA availability and prints multi-GPU information.
    Returns True if CUDA is available, False otherwise.
    """
    print(f"\n{Fore.CYAN}2. GPU / CUDA Multi-Device Verification{Style.RESET_ALL}")
    try:
        info = detect_and_save_nvidia_info()
        if info.get("cuda_available"):
            devs = info.get("devices", [])
            print(f"{Fore.GREEN}CUDA Version: {info.get('cuda_version', 'N/A')} | Detected {len(devs)} GPU(s):{Style.RESET_ALL}")
            for d in devs:
                print(f"  {Fore.GREEN}• [GPU {d.get('id')}] {d.get('gpu_name')} ({d.get('vram_gb')} GB VRAM, {d.get('nvenc_engines')}x NVENC){Style.RESET_ALL}")
            return True
        else:
            print(f"{Fore.RED}PyTorch CUDA is NOT AVAILABLE.{Style.RESET_ALL}")
            print(f"{Fore.YELLOW}  - Check if NVIDIA drivers are installed.{Style.RESET_ALL}")
            print(f"{Fore.YELLOW}  - Check if CUDA Toolkit is installed and its paths are configured correctly.{Style.RESET_ALL}")
            print(f"{Fore.YELLOW}  - Reinstall PyTorch with CUDA: uv pip install torch torchvision torchaudio --index-url https://download.pytorch.org/whl/cu128{Style.RESET_ALL}")
            print(f"{Fore.RED}Demucs and Spleeter will run on CPU, which can be significantly slower.{Style.RESET_ALL}")
            return False
    except Exception as e:
        print(f"{Fore.RED}An error occurred while checking for CUDA support: {e}{Style.RESET_ALL}")
        return False
