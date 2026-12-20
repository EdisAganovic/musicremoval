# DemucsPleeTer Standalone Windows CLI

Standalone command-line interface for AI audio/video source separation using the backend engines (**TIGER-DnR**, **Demucs**, and **Mel-Band / BS-Roformer & MDX23C**) without starting the web server, modifying the web-app library/projects, or using the YouTube downloader.

## Entry Point

Run from the repository root with the existing virtual environment:

```powershell
.\.venv\Scripts\python.exe .\main.py --help
.\.venv\Scripts\python.exe .\main.py separate --file "D:\media\episode.mp4" --output "D:\results" --model tiger --tiger-target dialogue_sfx --tiger-overlap 75 --gpus "0,1" --remove-silence
```

The installed `demucspleeter` entry point and `uv` are also supported:

```powershell
uv run demucspleeter --help
# or
uv run python main.py --help
```

Roformer/MDX models primarily separate or clean audio: vocals, music, reverb, noise, and bleed. Audio can also be extracted from a video input and the processed result exported with the video. TIGER separates dialogue, effects, and music; Demucs offers music-source separation.

## Commands Overview

| Command | Purpose |
| --- | --- |
| `separate` | Separate vocals/dialogue/BGM and export final audio or muxed MP4 video |
| `stems` | Export all individual WAV stems for a chosen model family |
| `pipeline` | Run a sequential/branching multi-pass workflow from a JSON spec |
| `models` | List all model families, checkpoints/aliases, variants, and stem names |
| `devices` | Inspect detected CUDA GPUs, VRAM, NVENC engines, batch sizes, and load split |
| `benchmark` | Benchmark batch sizes for `tiger` or Roformer checkpoints (saving is opt-in) |

---

## 1. `models` and `devices`

Inspect models and hardware without running inference or modifying settings:

```powershell
uv run demucspleeter models
uv run demucspleeter models --json

uv run demucspleeter devices
uv run demucspleeter devices --refresh --json
```

- `models`: reports `tiger` (`JusperLee/TIGER-DnR`, targets `dialogue_sfx|dialogue|sfx|music`, overlaps `50|75`), all 10 Roformer aliases & `.ckpt` filenames, Demucs (`htdemucs`, `htdemucs_ft`, `htdemucs_6s`).
- `devices`: reads cached `data/nvidia.json` (or probes hardware if missing). Pass `--refresh` to re-probe CUDA/NVENC and update `data/nvidia.json`.

---

## 2. `separate`

Separates primary track (vocals or dialogue/SFX) and optional instrumental track into a required `--output-dir` (`--output` / `-o`).

Outputs use `nomusic_<source>` names with the appropriate vocals/instrumental suffix. Existing names receive a numeric suffix; reruns do not overwrite earlier results. Use `--resume` to skip a completed input with matching settings and existing nonempty outputs.

### PowerShell Examples

```powershell
# Single video with TIGER-DnR (Dialogue + SFX, 75% overlap) across both GPUs
uv run demucspleeter separate `
  --file "D:\media\movie.mp4" `
  --output-dir "D:\out\movie" `
  --model tiger `
  --tiger-target dialogue_sfx `
  --tiger-overlap 75 `
  --gpus "0,1" `
  --gpu-split "60,40" `
  --gpu-batch-sizes "8,4" `
  --skip-video-encoding `
  --export-instrumental

# Single GPU (cuda:1 only) with Roformer alias 'bs' and JSON manifest
uv run demucspleeter separate `
  --file "D:\media\song.mp3" `
  --output "D:\out\song" `
  --model roformer `
  --roformer-model bs `
  --gpus 1 `
  --export-instrumental `
  --json

# Recursive folder batch with settings-identity resume
uv run demucspleeter separate `
  --folder "D:\media\episodes" `
  --recursive `
  --output-dir "D:\out\episodes" `
  --model demucs `
  --demucs-model htdemucs_ft `
  --resume `
  --json

# Dry-run plan check (no model downloads or execution)
uv run demucspleeter separate `
  --file "D:\media\movie.mkv" `
  --output-dir "D:\out\test" `
  --model tiger `
  --audio-track 1 `
  --duration 30 `
  --dry-run --json
```

### `separate` Options

| Flag | Default | Description |
| --- | --- | --- |
| `--output-dir`, `--output`, `-o` | *(required)* | Destination folder for outputs and `.demucspleeter_manifest.json` |
| `--file` | *(mutually exclusive w/ `--folder`)* | Input audio/video path (repeatable: `--file a.mp4 --file b.wav`) |
| `--folder` | *(mutually exclusive w/ `--file`)* | Input folder for batch processing. Choose a different folder for `--output-dir`. |
| `--recursive`, `-r` | `false` | Scan subfolders, skipping the output directory and its contents if nested under the input folder. |
| `--model` | `tiger` | `tiger` (`tiger_dnr`, `tiger-dnr`), `roformer` (`bgm`, `mel_band_roformer`), `demucs` |
| `--roformer-model` | `crowd` checkpoint | Any of the 10 Roformer keys (`crowd`, `kim`, `viperx`, `bs`, `duality`, `mdx`, `karaoke`, `dereverb`, `denoise`, `bleed`) or exact `.ckpt` |
| `--demucs-model` | `htdemucs` | `htdemucs`, `htdemucs_ft`, `htdemucs_6s` |
| `--tiger-target` | `dialogue_sfx` | `dialogue_sfx`, `dialogue`, `sfx`, `music` |
| `--tiger-overlap` | `50` | `50` (fast) or `75` (ultra HQ) |
| `--tiger-batch-size` | saved per-GPU/model | Override TIGER batch size for this invocation |
| `--roformer-batch-size` | saved per-GPU/model | Override Roformer batch size for this invocation |
| `--demucs-jobs` | `2` | Max parallel Demucs segment workers |
| `--duration` | `None` | Limit processing to first `N` seconds (`> 0`) |
| `--audio-track` | auto/default | Explicit FFmpeg audio stream index (`>= 0`) |
| `--export-instrumental` | `false` | Also export instrumental/music track |
| `--remove-silence` | `false` | Trim long silent gaps (retains 1.0s lead-in/out) |
| `--skip-video-encoding` | `false` | Stream-copy H.264 video when muxing MP4 (falls back to H.264 encode if source is not H.264) |
| `--super-keyframe` | `false` | Parallel multi-chunk NVENC video encode when CUDA is active |
| `--resolution` | `1080p` | `480p`, `720p`, `1080p`, `4k`, `2160p`, `original`, `source` |
| `--gpus` | all detected CUDA | Comma-separated GPU indices or strings (`0`, `0,1`, `cuda:0,cuda:1`) |
| `--device` | auto | Explicit device (`cpu`, `cuda:0`, `cuda:1`); mutually exclusive with `--gpus` |
| `--gpu-split` | saved split | Invocation-only workload % across selected GPUs (e.g. `60,40`) |
| `--gpu-batch-sizes` | saved batch sizes | Invocation-only per-GPU batch sizes (`8,4` or `cuda:0=8,cuda:1=4`) |
| `--resume` | `false` | Skip files whose `(source_stat, settings_identity)` already succeeded in `--output-dir` and whose outputs still exist |
| `--keep-temp`, `--temp` | `false` | Preserve temporary directories in `_temp/` |
| `--dry-run` | `false` | Validate inputs, devices, and settings and print plan without running models |
| `--json` | `false` | Write pure JSON manifest to stdout and redirect logs to stderr |
| `--manifest` | `None` | Save a JSON report to a separate file. Input paths, pipeline specs, supported media extensions and the resume ledger are reserved. |

---

## 3. `stems`

Exports individual WAV stems directly into `--output-dir` with collision-safe names (`<name>_<model>[_N]_<stem>.wav`).

### Exported Stems per Model

- `tiger`: `dialogue`, `sfx`, `music` (extracted in a single TIGER-DnR pass per chunk)
- `roformer`: `vocals`, `instrumental`
- `demucs` (`htdemucs`, `htdemucs_ft`): `drums`, `bass`, `other`, `vocals`
- `demucs` (`htdemucs_6s`): `drums`, `bass`, `other`, `vocals`, `guitar`, `piano`

### PowerShell Examples

```powershell
# Export all 3 TIGER-DnR stems using both GPUs
uv run demucspleeter stems `
  --file "D:\media\scene.mp4" `
  --output-dir "D:\out\scene_stems" `
  --model tiger `
  --tiger-overlap 75 `
  --gpus "0,1" `
  --json

# Export 6 Demucs stems (drums, bass, other, vocals, guitar, piano)
uv run demucspleeter stems `
  --file "D:\media\song.flac" `
  --output-dir "D:\out\song_6s" `
  --model demucs `
  --demucs-model htdemucs_6s `
  --gpus "0,1"

```

Note: `--model` is required on `stems`; choose `tiger`, `demucs`, or `roformer`.

---

## 4. `pipeline`

Runs a validated multi-pass JSON specification supporting sequential stem chaining (`<prior_pass>.<stem>`) and independent passes from `"source"`, with per-pass model/variant/GPU overrides. Intermediates are retained in `<output_dir>\intermediates\run_...\<NN>_<pass_name>\` and requested exports are copied to `<output_dir>\exports\`.

### Example `pipeline.json`

```json
{
  "source": "D:\\media\\movie.mp4",
  "duration": null,
  "audio_track": 0,
  "passes": [
    {
      "name": "pass1_tiger",
      "input": "source",
      "mode": "stems",
      "model": "tiger",
      "tiger_overlap": 75,
      "gpus": [0, 1],
      "gpu_split": [60, 40],
      "export": ["dialogue", "sfx"]
    },
    {
      "name": "pass2_dereverb",
      "input": "pass1_tiger.dialogue",
      "mode": "stems",
      "model": "roformer",
      "roformer_model": "dereverb",
      "gpus": [0],
      "export": ["vocals"]
    },
    {
      "name": "pass3_music_6s",
      "input": "pass1_tiger.music",
      "mode": "stems",
      "model": "demucs",
      "demucs_model": "htdemucs_6s",
      "gpus": [1],
      "export": false
    }
  ]
}
```

### PowerShell Invocation

```powershell
uv run demucspleeter pipeline `
  --spec "D:\jobs\pipeline.json" `
  --output-dir "D:\out\movie_pipeline" `
  --dry-run --json

uv run demucspleeter pipeline `
  --spec "D:\jobs\pipeline.json" `
  --output-dir "D:\out\movie_pipeline" `
  --json
```

### Pipeline Validation Rules

- Pass `name` must match `^[A-Za-z0-9][A-Za-z0-9_-]*$` and be unique.
- `input` must be `"source"` (or `"original"`) or `"<earlier_pass>.<stem>"`. Forward references, self-references, missing stems, and shell commands are rejected before any model loads.
- `mode` may be `"stems"` (default) or `"separate"`. In `"separate"` mode, valid output references are `primary` (alias `vocals`) and `instrumental` (only when `export_instrumental: true`).
- `export` may be `true` (all outputs), `false` (intermediates only), or an explicit list of valid stem names.
- Each real run gets its own `intermediates/run_.../` folder. Earlier intermediates and exports are retained on reruns.
- `duration` and `audio_track` apply to the pass input, including references to earlier stems. Top-level defaults apply only to passes reading `source`.
- `mode: "stems"` exports raw individual WAV stems. Options for a selected primary target, silence removal, an extra instrumental, or video export require `mode: "separate"`; incompatible options are rejected.

---

## 5. `benchmark`

Benchmarks batch size candidates across CUDA devices for `tiger` or any of the 10 Roformer checkpoints/aliases. Saving winning settings to `data/nvidia.json` is **opt-in** (`--save` / `--apply`).

```powershell
# Run benchmark without modifying saved batch/split config
uv run demucspleeter benchmark --model kim --duration 20 --batch-sizes "1,2,4,8" --json
uv run demucspleeter benchmark --model tiger --gpus 1 --duration 10 --batch-sizes "1,2" --json

# Run benchmark and persist optimal batch sizes + split to data/nvidia.json
uv run demucspleeter benchmark --model tiger --source "D:\media\clip.mp4" --duration 30 --batch-sizes "2,4,8" --save
```

---

## JSON Result Manifest & Exit Codes

When `--json` is passed, `stdout` contains only the JSON object (backend logs are redirected to `stderr`):

- `command`: `"separate" | "stems" | "pipeline" | "models" | "devices" | "benchmark"`
- `status`: `"completed" | "partial_failure" | "failed" | "dry_run" | "ok"`
- `exit_code`: integer exit code
- `output_dir`: absolute output directory path (processing commands)
- `effective_settings`: resolved model, variant, GPU, split, batch, and processing flags
- `results` / `passes`: per-item or per-pass status, `outputs` (absolute paths), `timings`, `elapsed_seconds`, `settings_identity`
- `outputs` / `exported_files`: flat list of absolute output file paths

The CLI writes `--manifest` to a temporary file before replacing the destination. If that write or replacement fails, `--json` still emits one result on stdout with a `manifest_error` and any completed outputs. A failed manifest write returns exit code 1 unless the command was interrupted.

### Exit Codes

| Code | Meaning |
| --- | --- |
| `0` | Success (or `--help` / `--dry-run`) |
| `1` | Validation error, missing input/device, single-item or partial/full batch failure |
| `2` | Invalid CLI syntax / missing required flags (`argparse`) |
| `130` | Interrupted via `Ctrl+C` (`KeyboardInterrupt`, triggers tracked child process cleanup) |

---

## Honest Scope & Limitations

- **Invocation-local GPU overrides**: `--gpus`, `--device`, `--gpu-split`, and `--gpu-batch-sizes` apply only to the current CLI run. An OOM retry lowers batch size in memory without changing saved batch/split settings. Hardware detection may refresh device metadata in `data/nvidia.json`.
- **TIGER-DnR checkpoint**: Only `JusperLee/TIGER-DnR` is supported; variants are `--tiger-target` and `--tiger-overlap` (`50` / `75`).
- **NVENC GPU selection**: `--device cpu` forces `libx264` and disables `super_keyframe`. Standard video export binds decoding and encoding to the first selected physical GPU. `--super-keyframe` distributes NVENC chunks across selected GPUs.
- **Benchmark device scope**: `benchmark --gpus 1` tests GPU 1 only; `--gpus "0,1"` tests both. Without `--save`, benchmark history and active batch/split settings are left unchanged. `--save` persists history and applies the measured recommendations.
- **No server/library mutation**: The CLI never starts FastAPI/Uvicorn and never writes to `data/library.json`, `data/tasks.json`, or `data/audio_projects/`.
