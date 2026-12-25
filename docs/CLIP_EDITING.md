<!-- Contract: editor actions -> track.clips -> autosave TrackState/AudioClip ->
project JSON -> Web Audio scheduling / NumPy mixdown -> WAV/AAC/video/batch export. -->
# Audio clips

`clips` is optional on a track: absent/null retains legacy full-source playback;
an empty array is an intentionally empty track. Each clip references a server-owned
project track by `source_track_id`, never a client-supplied file path.

Time fields are seconds: `start` is on the project timeline, `source_start` is in
the original source, and `duration` is the audible length. `source_duration`
provides the editor's trim bounds; renderers also clamp to the actual audio file.
Clip fades use a half-cosine envelope, in milliseconds, capped at half the clip.
`source_cuts` preserves source-relative legacy silence envelopes during edits.
Track `cuts` remains timeline-relative and applies after arranging clips.
`timeline_duration` retains trailing silence after gap deletes; ripple deletes
shorten it. Renderers take the maximum of that span and clip endpoints.

Consumers: clipEdits.js and useClipEditor.js (editing), ClipLane.jsx (waveforms),
useAudioEngine.js (scheduled playback), audio_project.py (validated persistence),
clip_render.py and audio_project_service.py (all mixdown consumers).
The shared `audio_clip_schema.py` also validates batch `TrackOverlay` snapshots;
batch preparation copies referenced source assets, including muted dependencies.

Split, trim and move preserve original source references. Gap delete leaves
timeline positions intact. Cut time removes the range from every track and the
video, and is recorded in the project's `time_cuts`. Clipboard paste inserts time on target tracks;
groups preserve relative offsets. Group edits commit one undo/autosave snapshot.
Markers and `bleed_regions` are stored in original (uncut) time and mapped through
`time_cuts` for display, so they follow Cut time and its undo.

Overlapping `cuts` multiply (cutEnvelope.js in the editor, NumPy in the mixdown).
Normalize keeps the original file: `audio_versions` lists the files of a track and
`audio_version` names the one in use (absent = original).

Deleting a source track used by another track is rejected until dependent clips
are removed. Clipboard contents are scoped to one project.

## Controls and validation

- C / Scissors tool: click the waveform to split; drag a time range to delete.
- S: split at the playhead. Drag clip headers to move, green edges to trim/restore.
- Delete: gap delete. Shift+Delete: Cut time, on all tracks.
- Ctrl+C / Ctrl+X / Ctrl+V: copy, cut and insert at the playhead, into the
  highlighted track (click a track to choose it). "Apply to" picks several tracks.
- More > Fade at cuts: use 5 ms half-cosine fades on new cut edges; Apply fades updates
  the selected range (or clips on the target tracks when no range is selected).
- Ctrl+wheel: zoom about the mouse. F: zoom the selection or selected clip.
  Zoom buttons anchor to the playhead; the ruler shows fine ticks in the viewport.

`node --test tests/*.test.mjs` in frontend and `python -m pytest -q` at project
root exercise edits, group gestures, clipboard, Web Audio scheduling, API
roundtrips, NumPy WAV samples, batch snapshots and legacy project compatibility.
For manual UI validation run Vite and open `/tests/fixtures/clip-editor.html`:
the fixture generates two tones and keeps all saves in memory.
