# Frontend Changelog

## [0.0.24] - 2026-12-06 🚀

### [Added]
- **Audio Studio**: Selection inspector with typed start/end times and fades (linked or separate), Listen buttons (selection, loop, pre-roll) and Quick silence (first/last N seconds, on one track or all). Shift+Space plays the selection, L loops it.
- **Audio Studio**: Edit history list with readable step names; click a step to go back. Each project remembers its zoom, minimized tracks, video panel and markers.
- **Audio Studio**: Markers (M or the Marker button; click to jump, double-click to rename, right-click to delete, [ and ] to step). Arrow keys nudge the selection (Ctrl: end edge, Shift: x10) or move the playhead.
- **Audio Studio**: Loudness panel shows each track in LUFS and can level all to -14 LUFS.
- **Separation**: Queue panel (running, waiting, recently finished) with Cancel, presets for model and options, time estimate before Start, "How long it usually takes" cards from your past runs, "Try another model" on finished jobs, and toast plus optional desktop notification when a job finishes.
- **Library**: Original-link button on every file that has one; missing files stay listed with a Re-download button; "Missing files" and "Recently separated" filters; tags with tag filters; bulk rename with pattern and live preview; Studio projects open from the Library.
- **Quick Jump (Ctrl+K)**: finds files and Studio projects, "Separate: file" actions and Library shortcuts.
- **Downloader**: audio format choice (Original with no re-encoding, MP3 320, FLAC, WAV) with size estimates; title, artist, cover art (MP3) and chapters saved inside the file; optional file name pattern ({title}, {channel}, {date}, {id}); download only a part of a video (start/end, saved as its own file); a link already in your Library is flagged and skipped in the queue, with Download again; paste many links at once; preview shows channel, length, chapters and size; speed, time left and running time per download, also in the queue.
- **Downloader**: the link box takes one link or many (one per line): Analyze lists every link with title and length, skips ones already in your Library, then "Add N to queue". Two columns on wide screens (setup on the left, queue on the right, each scrolling on its own). The preview shows the video length (also on the thumbnail) and a collapsible description. A "Download only a part" option is always visible, and a note lists supported sites (YouTube, Facebook, X, Instagram, TikTok, Pinterest and more) and what is not possible (DRM services).
- **Downloader**: video downloads default to H.264 (AVC), which joins into MP4 without re-encoding.
- **Separation**: finished jobs in the queue panel have Vocals and Music play buttons.

### [Changed]
- Sidebar order: Downloader is now first (then Separation, Music Analyzer, Audio Studio, Library). The app still opens on Separation.
- Downloader: the big paste box folds to two lines after Analyze; progress with speed, time left, running time and Cancel replaces the Download buttons while a download runs (settings lock); one "Download complete" card at the top with Play, Open in Separation, Show in Library and Download another; the clean-link note shows only for playlist/time parameters; the queue starts open with the active download first; Audio/Video choice is remembered; desktop notification when a download finishes in a background window.
- Separation queue: "Recently finished" has a Clear button and starts empty after every app start.
- Removed the unused old Downloader layout and its components (about 800 lines).
- **Audio Studio**: simpler layout. Split, Silence, Delete, Cut time and the clipboard sit in one toolbar row; "Apply to" picks the tracks for all of them (it replaces the All stems, Group and Quick silence track pickers); fades and "silence first/last N seconds" are under More; all exports are in one Export menu; the Scissors tool sits next to Select and Silence. Click a track to paste into it (it is highlighted). Search and source filter appear only with more than five tracks.

### [Fixed]
- **Audio Studio**: overlapping silenced parts no longer stop playback from starting.
- **Audio Studio**: Undo restores a track's original audio after Normalize or loudness leveling.
- **Audio Studio**: one volume or pan drag is one undo step; history keeps the last 200 steps and no longer copies waveforms.
- **Audio Studio**: markers and highlighted bleed regions move with Cut time; a marker inside a removed part comes back on Undo.
- **Audio Studio**: mono tracks play at the same level as in the export.
- Undo history no longer records a duplicate "Edit" step.
- Studio transport bar wraps instead of overlapping on medium widths.

## [0.0.23] - 2026-12-06 🚀

### [Added]
- **Library**: Responsive layout (wrapped names, collapsing columns, "more actions" menu), floating bulk-action bar, filter chips with counts, new sort options and a Size column, "Project" badges that open the Studio project, duplicate badges, keyboard navigation (arrows, Enter/Space, Del, Ctrl+A, Esc), drag files from Explorer to import, remembered view.
- **Help**: ⓘ explanations for Copy H.264 video, Remove silence and TIGER targets (SFX, Foley).

### [Changed]
- TIGER target labels use plain wording ("Sound effects only (SFX)").

## [0.0.22] - 2026-12-06 🚀

### [Added]
- **Audio Studio**: Selection overlay redesigned with curved fade ramps; it switches between an in-selection strip and a docked callout depending on width. Fade in and fade out can each be turned off (hard edge).
- **Audio Studio**: Silence tool: drag over a track and release to mute that part.
- **Audio Studio**: Compact track header with delete, model badge and double-click to minimize or restore (animated). Clear separators between tracks.
- **Audio Studio**: Editor height fills the window; zoom/fit controls (green) moved to the toolbar; export buttons grouped on the right; video full-screen; project and action buttons aligned with the mixer and search.
- **Video**: Notice card when the browser cannot play a video, in the Library preview and the Studio reference player.
- **Library**: Single click highlights a row; Ctrl and Shift for multiple selection.
- `update.bat` runs `git pull`.

### [Removed]
- Razor/Split tool and its S/C shortcuts (there is no clip model to split into).

## [0.0.21] - 2026-12-05 🚀

### [Added]
- **Audio Studio**: Double-click rename on compact track titles; new track options panel (model info, level/pan readouts with reset, tools, confirmed delete); ⓘ help for advanced terms.
- **Separation**: Model info box describing each model and the hardware it runs on.
- **Downloader**: "Clean link automatically" (removes playlist and extra parameters) and the yt-dlp version.
- **Music Analyzer**: AI engine card with CLI version and model picker; clearer 3-step layout. The tab and its Library actions are hidden when Antigravity is not installed.

### [Fixed]
- Timeline selection overlay no longer overlaps on short selections.
- Timeline clicks used a stale project duration, so they landed at the wrong time; the playhead now also moves while paused.
- Library opens faster (parallel loading and a lighter storage call).

---

## [0.0.20] - 2026-09-13 🚀

### [Added]
- **In-App Video Preview**: Video library items now open in a native, seekable preview dialog instead of being sent to the audio-only player. Unsupported browser codecs retain an "Open in Desktop Player" fallback.
- **Original Source Link**: Video rows and their context menu now provide a direct action to open the saved original YouTube/source URL.

---

## [0.0.19] - 2026-08-31 🚀

### [Added]
- **Audio Splitter Pro Rebranding**: Updated application branding, title bars, and diagnostics reports across the entire web application.
- **Collapsible Folders Sidebar**: Interactive folder tree with real-time file counts for `Download`, `NoMusic`, and all show/series subfolders.
- **Direct Disk Folder Discovery**: Auto-detects physical subdirectories on disk (`GET /api/library/folders`), instantly displaying newly created and empty folders in the tree.
- **Root-Only Default View**: By default, the library table displays only direct root files to keep the main list clean and uncluttered.
- **Instant Drag & Drop File Moving**: Drag single or multi-selected files directly into sidebar folders with zero-delay optimistic UI updates and background synchronization (`POST /api/library/move`).
- **On-the-Fly Folder Creation**: `[ 📁+ ]` modal in the sidebar header to create subfolders in `Download` or `NoMusic` without page reload.
- **Centered Floating Audio Player**: Mathematically centered bottom media player across all screen sizes with smooth spring animations.
- **Library TTL Caching & Fast Scanning**: High-speed iterative directory traversal (`os.scandir`) and in-memory TTL caching reducing scan latency.

---

## [0.0.18] - 2026-08-20 ⚡

### [Added]
- **Remove Silence (1s Padding) Toggle**: Added toggle switch to the Separation tab to automatically trim silence gaps from separated vocals while preserving a 1.0s margin before and after vocal phrases for smooth, natural listening flow. Supported in single-file upload, library file selection, and batch folder queues.

---

## [0.0.17] - 2026-07-10 🛠️

### [Added]
- **Instrumental/Karaoke toggle**: New "Also Export Instrumental" switch in the Separation tab. When the backend finishes, a "Play instrumental" button appears alongside the existing Play/Open Folder actions if a karaoke track was produced.
- **Quick Preview mode**: New toggle + seconds input (single-file mode only) lets you process just the first N seconds of a file to A/B Spleeter vs Demucs vs Both before committing to the full run.
- **Bulk "Separate Selected"**: Library tab multi-select now has a "Separate N" button next to bulk delete. It builds a batch via the new `/api/folder/scan-files` + `/api/folder-queue/process` endpoints and hands the running batch off to the Separation tab for progress tracking.
- **Library pagination**: New page-size selector (25/50/100/250) with prev/next controls under the file table, so large libraries don't render every row at once.

### [Fixed]
- **Duplicate API method**: Removed a dead duplicate `libraryAPI.delete` definition in `api/index.js` that silently shadowed the real one.
- **Fragile global `event` reference**: The "Copy as Markdown" button in the System Info modal read the deprecated global `event` object instead of its own handler argument.
- **Cancelled downloads showing as failed**: Queue items now render a distinct "CANCELLED" badge/icon instead of falling into the "FAILED" state.
- **Idle polling overhead**: `DownloaderTab`'s three always-on polling intervals (200ms/1s/2s for download status, active downloads, and queue) now skip their network call while the tab/document is hidden, matching the pattern already used for notifications and console logs.

---

## [0.1.4] - 2026-05-07 🎯

### [Added]
- **Resume Badge**: Folder scan results now show "(ALREADY PROCESSED)" for files that already have output in `nomusic/`. These files are auto-deselected.
- **Random Delay Toggle**: New toggle switch in the downloader tab to enable/disable anti-bot random delays between queue downloads.

### [Fixed]
- **Subfolder State**: Fixed `playlistSubfolder` vs `subfolder` state variable — custom subfolder input is no longer bypassed when downloading from playlists.

---

## [0.0.13] - 2026-03-07 🚀

### [Added]
- **Emerald Green Theme**: Complete visual theme overhaul. All primary accents, gradients, search highlights, and component borders transitioned to emerald green.
- **Interactive State Refinement**: Added better tooltips and hover effects to the Library list items.

### [Fixed]
- **Theme Consistency**: Applied the emerald green theme to the search focus bar and active pagination indicators.

---

## [0.0.12] - 2026-03-07 🚀

### [Fixed]
- **Version Display**: App header now correctly displays `v0.0.12`, synced across the entire stack.
- **UI Responsiveness**: Improved interface stability during long-running background synchronization tasks.

---


### [Added]
- **Diagnostics Panel**: New modal accessible via System Info → Diagnostics button. Shows CUDA, packages, FFmpeg, disk, model files, and live Demucs test.
- **TIMEOUT Badge**: Orange status badge for sections that timed out during diagnostics.
- **Copy Report**: One-click copy of full diagnostic report as markdown for sharing.
- **Loading Hints**: "CUDA and Demucs checks may take up to 20 seconds" shown during diagnostics loading.

### [Fixed]
- **Diagnostics Timeout**: Increased axios timeout from 30s → 60s to accommodate slow machines where torch import takes 20s.
- **Timed Out Sections**: CUDA and Demucs sections now show orange timeout banner with recovery advice instead of failing silently.
- **Spinner Squashing**: Added `flex-shrink-0` to all loading spinners in the downloader tab. Prevents icons from shrinking when displayed alongside long status text like "Analyzing...".

---
## [0.0.11] - 2026-03-03 🎨

### [Added]
- **Cancel All Button**: New button in Active Downloads to halt current tasks and clear queue.
- **Force Cancellation UI**: Handles cancelling of stuck tasks even after server restarts.

### [Fixed]
- **Subfolder Support**: Fixed "Download Now" bypassing the custom subfolder field.
- **Playlist Progress Persistence**: Fixed polling state where playlist index (e.g. 1/41) would disappear.
- **Duplicate Handlers**: Cleaned up duplicate `handleCancelDownload` and `handleCancelAll` definitions.

---
## [0.0.10] - 2026-03-03 🔧
- **System Info Footer**: FDK_AAC installation status rendered inline.
- **Separation Icon**: Swapped visual elements to `AudioLines`.
