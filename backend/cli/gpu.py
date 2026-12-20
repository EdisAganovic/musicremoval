"""Invocation-local GPU selection, workload split, and batch-size validation & context."""
from contextlib import nullcontext
import math


def _normalize_device_token(token) -> str:
    raw = str(token).strip().lower()
    if not raw:
        raise ValueError("Empty GPU/device specification")
    if raw == "cpu":
        return "cpu"
    if raw.startswith("cuda:"):
        idx_str = raw.split(":", 1)[1].strip()
    else:
        idx_str = raw
    if not idx_str.isdigit():
        raise ValueError(f"Invalid GPU device '{token}'. Expected 'cpu', an integer index (e.g. 0), or 'cuda:N'")
    return f"cuda:{int(idx_str)}"


def parse_gpus_arg(gpus_value) -> list[str] | None:
    if gpus_value is None:
        return None
    if isinstance(gpus_value, (list, tuple)):
        tokens = list(gpus_value)
    elif isinstance(gpus_value, int) and not isinstance(gpus_value, bool):
        tokens = [gpus_value]
    elif isinstance(gpus_value, str):
        tokens = [part.strip() for part in gpus_value.split(",") if part.strip()]
    else:
        raise ValueError(f"Invalid --gpus value: {gpus_value!r}")

    if not tokens:
        raise ValueError("--gpus cannot be empty")

    devices = []
    for tok in tokens:
        dev = _normalize_device_token(tok)
        if dev == "cpu":
            raise ValueError("Use --device cpu instead of --gpus cpu")
        if dev in devices:
            raise ValueError(f"Duplicate GPU '{dev}' in --gpus")
        devices.append(dev)
    return devices


def parse_device_arg(device_value: str | None) -> tuple[bool, list[str] | None]:
    if device_value is None:
        return False, None
    dev = _normalize_device_token(device_value)
    if dev == "cpu":
        return True, []
    return False, [dev]


def parse_gpu_split_arg(split_value, selected_devices: list[str]) -> dict[str, float] | None:
    if split_value is None:
        return None
    if not selected_devices:
        raise ValueError("--gpu-split cannot be used with CPU-only execution")

    if isinstance(split_value, dict):
        split = {}
        for k, v in split_value.items():
            dev = _normalize_device_token(k)
            split[dev] = float(v)
        if set(split.keys()) != set(selected_devices):
            raise ValueError(f"--gpu-split keys {sorted(split.keys())} must match selected GPUs {selected_devices}")
    else:
        if isinstance(split_value, (list, tuple)):
            raw_parts = list(split_value)
        elif isinstance(split_value, str):
            raw_parts = [p.strip() for p in split_value.split(",") if p.strip()]
        else:
            raise ValueError(f"Invalid --gpu-split value: {split_value!r}")
        if len(raw_parts) != len(selected_devices):
            raise ValueError(
                f"--gpu-split count ({len(raw_parts)}) must match selected GPU count ({len(selected_devices)}: {', '.join(selected_devices)})"
            )
        split = {}
        for dev, raw_val in zip(selected_devices, raw_parts):
            try:
                val = float(raw_val)
            except (TypeError, ValueError) as exc:
                raise ValueError(f"Invalid --gpu-split percentage '{raw_val}'") from exc
            split[dev] = val

    for dev, val in split.items():
        if not math.isfinite(val) or val <= 0 or val > 100:
            raise ValueError(f"Invalid workload split {val} for {dev}; must be > 0 and <= 100")

    total = sum(split.values())
    if abs(total - 100.0) > 0.05:
        raise ValueError(f"--gpu-split percentages must sum to 100 (got {total:.2f})")

    return split


def parse_gpu_batch_sizes_arg(batch_value, selected_devices: list[str]) -> dict[str, int] | None:
    if batch_value is None:
        return None
    if not selected_devices:
        raise ValueError("--gpu-batch-sizes cannot be used with CPU-only execution")

    parsed: dict[str, int] = {}
    if isinstance(batch_value, dict):
        for k, v in batch_value.items():
            dev = _normalize_device_token(k)
            if dev not in selected_devices:
                raise ValueError(f"--gpu-batch-sizes device '{dev}' is not in selected GPUs {selected_devices}")
            parsed[dev] = _parse_positive_int(v, f"--gpu-batch-sizes[{dev}]")
        return parsed

    if isinstance(batch_value, (list, tuple)):
        raw_parts = list(batch_value)
    elif isinstance(batch_value, str):
        raw_parts = [p.strip() for p in batch_value.split(",") if p.strip()]
    else:
        raise ValueError(f"Invalid --gpu-batch-sizes value: {batch_value!r}")

    if not raw_parts:
        raise ValueError("--gpu-batch-sizes cannot be empty")

    if any("=" in str(p) for p in raw_parts):
        if not all("=" in str(p) for p in raw_parts):
            raise ValueError("Do not mix keyed (cuda:0=8) and positional entries in --gpu-batch-sizes")
        for item in raw_parts:
            k, v = str(item).split("=", 1)
            dev = _normalize_device_token(k)
            if dev not in selected_devices:
                raise ValueError(f"--gpu-batch-sizes device '{dev}' is not in selected GPUs {selected_devices}")
            parsed[dev] = _parse_positive_int(v, f"--gpu-batch-sizes[{dev}]")
        return parsed

    if len(raw_parts) != len(selected_devices):
        raise ValueError(
            f"--gpu-batch-sizes count ({len(raw_parts)}) must match selected GPU count ({len(selected_devices)}: {', '.join(selected_devices)})"
        )
    for dev, raw_val in zip(selected_devices, raw_parts):
        parsed[dev] = _parse_positive_int(raw_val, f"--gpu-batch-sizes[{dev}]")
    return parsed


def _parse_positive_int(value, label: str) -> int:
    if isinstance(value, bool):
        raise ValueError(f"{label} must be a positive integer")
    try:
        ival = int(value)
    except (TypeError, ValueError) as exc:
        raise ValueError(f"{label} must be a positive integer (got '{value}')") from exc
    if ival < 1:
        raise ValueError(f"{label} must be >= 1 (got {ival})")
    return ival


def resolve_gpu_plan(
    *,
    gpus=None,
    device=None,
    gpu_split=None,
    gpu_batch_sizes=None,
    model_id_for_batch: str | None = None,
    explicit_model_batch_size: int | None = None,
) -> dict:
    """
    Validates requested GPU selection, load split, and batch sizes against real hardware config.
    Never modifies data/nvidia.json.
    """
    from modules.module_cuda import get_real_nvidia_config

    if gpus is not None and device is not None:
        raise ValueError("Specify either --gpus or --device, not both")

    if gpu_batch_sizes is not None and explicit_model_batch_size is not None:
        raise ValueError("Cannot combine --gpu-batch-sizes with --tiger-batch-size / --roformer-batch-size")

    real_cfg = get_real_nvidia_config()
    real_devices = real_cfg.get("devices", [])
    available_cuda = [d.get("device_str", f"cuda:{d.get('id')}") for d in real_devices]

    force_cpu = False
    requested_devices: list[str] | None = None

    if device is not None:
        force_cpu, requested_devices = parse_device_arg(device)
    elif gpus is not None:
        requested_devices = parse_gpus_arg(gpus)

    if force_cpu:
        if gpu_split is not None or gpu_batch_sizes is not None:
            raise ValueError("Cannot use --gpu-split or --gpu-batch-sizes when --device cpu is selected")
        return {
            "force_cpu": True,
            "devices": ["cpu"],
            "cuda_devices": [],
            "load_split": None,
            "batch_sizes": None,
            "model_batch_sizes": None,
            "effective_batches": {"cpu": 1},
            "override_active": True,
        }

    if requested_devices is not None:
        missing = [d for d in requested_devices if d not in available_cuda]
        if missing:
            avail_str = ", ".join(available_cuda) if available_cuda else "none (CUDA unavailable)"
            raise ValueError(
                f"Requested GPU device(s) unavailable: {', '.join(missing)}. Available CUDA devices: {avail_str}"
            )
        selected_cuda = requested_devices
    else:
        selected_cuda = list(available_cuda)

    if not selected_cuda:
        if gpu_split is not None or gpu_batch_sizes is not None:
            raise ValueError("No CUDA GPUs available for --gpu-split or --gpu-batch-sizes")
        return {
            "force_cpu": False,
            "devices": ["cpu"],
            "cuda_devices": [],
            "load_split": None,
            "batch_sizes": None,
            "model_batch_sizes": None,
            "effective_batches": {"cpu": 1},
            "override_active": False,
        }

    parsed_split = parse_gpu_split_arg(gpu_split, selected_cuda)
    parsed_batches = parse_gpu_batch_sizes_arg(gpu_batch_sizes, selected_cuda)

    model_batch_sizes = None
    if explicit_model_batch_size is not None and model_id_for_batch:
        bs_val = _parse_positive_int(explicit_model_batch_size, "batch_size")
        model_batch_sizes = {dev: {model_id_for_batch: bs_val} for dev in selected_cuda}

    # Compute effective per-device summary for dry-run / manifest reporting
    by_dev = {d.get("device_str", f"cuda:{d.get('id')}"): d for d in real_devices}
    effective_split = {}
    if parsed_split is not None:
        effective_split = dict(parsed_split)
    elif len(selected_cuda) > 1:
        weights = [max(0.0, float(by_dev[d].get("load_percent") or by_dev[d].get("vram_gb") or 1.0)) for d in selected_cuda]
        total_w = sum(weights) or float(len(selected_cuda))
        effective_split = {d: round((w / total_w) * 100.0, 2) for d, w in zip(selected_cuda, weights)}
    else:
        effective_split = {selected_cuda[0]: 100.0}

    effective_batches = {}
    for d in selected_cuda:
        if parsed_batches and d in parsed_batches:
            effective_batches[d] = parsed_batches[d]
        elif model_batch_sizes and d in model_batch_sizes and model_id_for_batch in model_batch_sizes[d]:
            effective_batches[d] = model_batch_sizes[d][model_id_for_batch]
        else:
            dev_info = by_dev.get(d, {})
            m_sizes = dev_info.get("model_batch_sizes") or {}
            if model_id_for_batch and model_id_for_batch in m_sizes:
                effective_batches[d] = int(m_sizes[model_id_for_batch])
            else:
                effective_batches[d] = int(dev_info.get("batch_size") or 4)

    override_active = bool(
        requested_devices is not None
        or parsed_split is not None
        or parsed_batches is not None
        or model_batch_sizes is not None
    )

    return {
        "force_cpu": False,
        "devices": list(selected_cuda),
        "cuda_devices": list(selected_cuda),
        "load_split": effective_split,
        "batch_sizes": parsed_batches,
        "model_batch_sizes": model_batch_sizes,
        "effective_batches": effective_batches,
        "override_active": override_active,
        "explicit_split": parsed_split is not None,
    }


def apply_gpu_plan(plan: dict):
    """Return a context manager activating invocation-local overrides for `plan`."""
    if not plan:
        return nullcontext()
    from modules.module_cuda import invocation_gpu_overrides

    return invocation_gpu_overrides(
        devices=plan["cuda_devices"] if not plan.get("force_cpu") else None,
        load_split=plan.get("load_split") if plan.get("explicit_split") else None,
        batch_sizes=plan.get("batch_sizes"),
        model_batch_sizes=plan.get("model_batch_sizes"),
        force_cpu=bool(plan.get("force_cpu")),
    )
