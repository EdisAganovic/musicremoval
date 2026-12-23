"""Divide a file into one contiguous workload per selected GPU."""
from modules.module_cuda import get_nvidia_config


def plan_gpu_partitions(duration, devices):
    cuda_devices = list(dict.fromkeys(device for device in devices if str(device).startswith("cuda")))
    if len(cuda_devices) < 2 or duration <= 0:
        return []
    configured = {d.get("device_str", f"cuda:{d.get('id')}"): d.get("load_percent")
                  for d in get_nvidia_config().get("devices", [])}
    raw_weights = [
        max(float(configured[device]) if configured.get(device) is not None else 1.0, 0.0)
        for device in cuda_devices
    ]
    active = [(d, w) for d, w in zip(cuda_devices, raw_weights) if w > 0]
    if len(active) < 2:
        return []
    cuda_devices = [d for d, _ in active]
    weights = [w for _, w in active]
    total = sum(weights)
    plan, start = [], 0.0
    for index, (device, weight) in enumerate(zip(cuda_devices, weights)):
        end = duration if index == len(weights) - 1 else start + duration * weight / total
        plan.append((device, start, end - start))
        start = end
    return plan
