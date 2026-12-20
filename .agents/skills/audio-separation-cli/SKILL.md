---
name: audio-separation-cli
description: Run standalone local audio and video separation on the user's Windows PC with TIGER-DnR, Demucs, or Roformer/MDX. Follow explicit model, target, GPU, and export instructions; support individual stems, folder batches, silence removal, and multiple separation passes. Use for separation work, not downloading media or transcribing speech.
---

# Audio separation CLI

Use the installed demucspleeter project directly. No web app or server is needed. The CLI supports only TIGER, Demucs, and Roformer/MDX; use an explicit `--model` matching the user’s request. Its default is TIGER.

## Local installation

The current project is `D:\PYTHON_PROJEKTI_2025\demucspleeter`. Use its virtual environment rather than a global Python installation:

```powershell
$repo = 'D:\PYTHON_PROJEKTI_2025\demucspleeter'
$python = Join-Path $repo '.venv\Scripts\python.exe'
& $python (Join-Path $repo 'main.py') --help
```

Run from the project folder, using literal paths and proper PowerShell argument arrays. If the project moved, locate `main.py` and `.venv\Scripts\python.exe` together or ask for the new location. Do not reinstall dependencies as a routine first step.

Read [references/cli.md](references/cli.md) for the command, pipeline JSON, output manifest, and option contracts. If the installed project has changed, check `<project>\docs\CLI.md` and the relevant subcommand's `--help` for the current contract. The `models` command lists supported model variants and checkpoint aliases; `devices` identifies GPUs. Both can be used without starting a server.

For example, a request to keep dialogue and effects with TIGER at 75% overlap, use both GPUs, and remove silence maps to:

```powershell
& $python (Join-Path $repo 'main.py') separate --file 'D:\media\episode.mp4' --output 'D:\results' --model tiger --tiger-target dialogue_sfx --tiger-overlap 75 --gpus '0,1' --remove-silence --json
```

Replace the example paths and settings with the user's choices. Use `--gpus '1'` for GPU 1 alone. Use `--model demucs --demucs-model htdemucs_ft` for explicitly requested fine-tuned Demucs, or `--model roformer --roformer-model kim` for the Kim checkpoint.

## Follow the user's settings

The user knows which models and settings they want. Translate their instructions into CLI arguments and execute the requested job. Do not substitute a recommended model, change overlap, change GPU count, add silence removal, or run extra model comparisons unless asked. Preserve the user's chosen model in later passes.

- “Tiger”, “TIGER-DnR”: the TIGER family. Targets are `dialogue_sfx` (speech and effects, music removed), `dialogue`, `sfx`, and `music`.
- TIGER fast/50% means overlap `50`; HQ/75% means overlap `75`. These are processing modes of the existing checkpoint, not different downloaded TIGER versions. Ask for clarification if a requested version is absent from `models`.
- “Demux”, “Demucs”: Demucs. Resolve an explicitly requested variant such as `htdemucs`, `htdemucs_ft`, or `htdemucs_6s` through `models`.
- Roformer/MDX: primarily audio separation and cleanup. A video input is also supported by extracting its audio and exporting the processed result with video when requested. Preserve the requested checkpoint or alias. The variants include crowd/BGM, Kim, ViperX, BS-Roformer, duality, MDX, karaoke, dereverb, denoise, and bleed suppression. These are different operations; do not silently interchange them.
- “One GPU” means use one explicitly selected device. “Both GPUs” means select both available devices. Keep physical GPU indices unchanged. On the current PC GPU 0 is RTX 5070 Ti (16 GB), GPU 1 is RTX 3080 (10 GB); verify using `devices` if needed.
- “Remove silence”, “ukloni tišinu”, or a clear dictation variant means silence removal. Leave this off unless requested, because it shortens the output and changes synchronization with the source.
- Keep audio **tracks/stems** distinct from stereo **channels** and GPU **batch sizes** distinct from a folder batch of files.

Ask only about missing information that affects the job: input path, supplied destination folder, an ambiguous model/target, or unspecified settings the user explicitly wants controlled. Carry forward settings already provided in the chat. Do not ask for confirmation of a fully specified separation request.

## Run and verify

Use `separate` for the normal processed audio/video result, `stems` for actual individual WAV stems, and `pipeline` for a connected multi-pass workflow. Independent jobs can use separate CLI invocations. In a pipeline distinguish “run both models on the original” from “feed this stem into the next model”; encode that distinction using the documented input references.

Always pass the supplied output folder. Keep source media intact. Do not overwrite an existing result just to reuse its name. Use a dry run when a complex plan needs validation; it is not evidence of completed inference.

Use invocation-local GPU, workload split, and batch options. Do not change web-app defaults or persist benchmark recommendations unless the user requests that. Run `benchmark` only when asked; it performs real inference.

Follow a running job to completion. Read the exit status and result manifest, verify reported outputs exist and are nonempty, and use FFprobe for duration/stream checks when relevant. If a model fails, report its error; do not switch models silently or claim success based only on a started process. Report the model/settings used and link the resulting files or destination folder. Distinguish tested inference from argument-only or dry-run validation.
