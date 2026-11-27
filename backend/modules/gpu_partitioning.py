"""Divide a file into one contiguous workload per selected GPU."""
from modules.module_cuda import get_nvidia_config


def plan_gpu_partitions(duration, devices):
    cuda_devices = list(dict.fromkeys(device for device in devices if str(device).startswith("cuda")))
    if len(cuda_devices) < 2 or duration <= 0:
        return []
    configured = {d.get("device_str", f"cuda:{d.get('id')}"): d.get("load_percent", 1)
                  for d in get_nvidia_config().get("devices", [])}
    weights = [float(configured.get(device, 1)) for device in cuda_devices]
    weights = [max(w, 0.0) for w in weights]
    if sum(weights) <= 0:
        weights = [1.0] * len(weights)
    total = sum(weights)
    plan, start = [], 0.0
    for index, (device, weight) in enumerate(zip(cuda_devices, weights)):
        end = duration if index == len(weights) - 1 else start + duration * weight / total
        plan.append((device, start, end - start))
        start = end
    return plan
