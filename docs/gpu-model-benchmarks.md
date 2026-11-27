# GPU benchmarks by model

Open **Batch Settings & Benchmark** and choose **Model for batch settings & benchmark**. TIGER and each Roformer/MDX23C checkpoint have separate batch settings for each GPU.

Choose the clip duration and click **Run Benchmark**. Successful runs save measured recommendations and apply the batch sizes for the selected model. Models without a saved setting use the existing GPU batch default until you save a setting or run a benchmark.

The panel shows the latest saved recommendation, its date, audio duration, and throughput. Expand **Previous benchmarks** to compare earlier runs. Up to ten runs are retained for each model across application restarts. **Apply saved recommendations** restores the latest measured settings after manual changes.

The GPU workload split remains a shared setting. Applying benchmark recommendations also updates that split when the result includes a valid dual-GPU split.

## Data flow

Model selection → benchmark request with `model_id` → selected model inference → saved benchmark history → recommendations in the panel → per-model batch settings → separation workers.

Model IDs are `tiger` or the exact checkpoint filename used by the separation model picker. `/api/gpu-config` returns `devices[].model_batch_sizes`; batch updates include `model_id`. `/api/gpu-benchmark` returns a `history` map keyed by model ID. `/api/gpu-benchmark/apply` accepts `model_id` and restores that model's latest persisted result. Settings and history are stored in `data/nvidia.json`.

The command-line benchmark also accepts `--model tiger` or `--model <checkpoint filename>`.
