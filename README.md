# Audio Splitter Pro

**Version:** 0.0.24

Remove vocals or background music from any video or audio file with AI (Demucs, Spleeter, Roformer, TIGER-DnR), then fine-tune the result in a built-in multi-track Audio Studio. Download from YouTube and 1,800+ other sites. Everything runs on your own PC, in your browser.

![Version](https://img.shields.io/badge/version-0.0.24-emerald)
![Python](https://img.shields.io/badge/python-3.11+-blue.svg)
![FastAPI](https://img.shields.io/badge/fastapi-0.129+-green.svg)
![React](https://img.shields.io/badge/react-18.0+-61dafb.svg)

## What it does

- **Downloader**: paste one or many links, pick audio (Original, MP3, FLAC, WAV) or MP4 video, download only a part, queue it.
- **Separation**: split vocals and music, with a queue, time estimates and a choice of AI models.
- **Audio Studio**: multi-track editor with fades, markers, silence, loudness and export.
- **Library**: browse, play, tag, rename and re-process your files.
- **Music Analyzer**: finds music inside speech and makes SRT cues (needs the Antigravity CLI).

## What's new

<!-- Keep only the last 3 versions here, in plain words. Update on every release. Full details: docs/*_changelog.md -->

**0.0.24**
- Downloader: many links at once, video length and description, audio format choice, tags and cover art saved in the file, download only a part, skips what you already have, queue on the right with live progress.
- Separation: queue panel with Cancel, time estimates, "try another model", play buttons for finished jobs and a Clear button.
- Audio Studio: markers, loudness panel, arrow-key nudge.
- Library: original-link and Re-download, tags, bulk rename, "Missing files" filter.
- Faster start and a new `setup.bat` for the one-time installs. The temp-file cleanup now works.

**0.0.23**
- Library: responsive layout, bulk-action bar, filter chips, sorting, duplicate badges and keyboard navigation.
- Plain-wording help for TIGER targets and video options.

**0.0.22**
- Audio Studio: redesigned fade selection, silence tool, compact track headers and a larger editor.
- Notice when the browser cannot play a video.
- `update.bat` pulls the latest code.

## Quick start (Windows)

You need an NVIDIA GPU (recommended), and internet for the first setup.

1. Run **`setup.bat`** once. It installs everything (Python 3.11 via uv, CUDA PyTorch, app and frontend packages).
2. Run **`run_app.bat`** to start. It opens http://localhost:5173 (backend on port 5170).

Run `setup.bat` again after an update that adds packages. Other devices on your network can open `http://<your-pc-ip>:5173`.

## More

- [Full guide](docs/README_FULL.md): manual install, command line, configuration, troubleshooting, tips.
- [Architecture](docs/ARCHITECTURE.md)
- Changelogs: [frontend](docs/frontend_changelog.md), [backend](docs/backend_changelog.md)

## Credits

Demucs (Facebook Research), Spleeter (Deezer), yt-dlp, FFmpeg.
