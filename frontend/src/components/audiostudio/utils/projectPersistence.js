// Studio controls -> editable track overlays -> POST save-state -> server track
// registry/project.json -> render-mix or mux-video -> export preview.
// Each project's writes are serialized so a late autosave cannot undo a newer save.
export function createProjectPersistence({ save, onError = () => {}, delay = 400 }) {
  const projects = new Map();

  function flush(projectId) {
    const entry = projects.get(projectId);
    if (!entry) return Promise.resolve();
    clearTimeout(entry.timer);
    entry.timer = null;
    if (!entry.pending) return entry.tail;
    const tracks = entry.pending;
    const revision = entry.revision;
    entry.pending = null;
    const request = entry.tail.catch(() => {}).then(() => save(projectId, tracks)).catch((error) => {
      if (entry.revision === revision) entry.pending = tracks;
      onError(error);
      throw error;
    });
    entry.tail = request;
    // Debounced saves have no caller to await their rejection; flush still rejects
    // so export/project switching can stop when persistence fails.
    request.catch(() => {});
    return request;
  }

  function schedule(projectId, tracks) {
    let entry = projects.get(projectId);
    if (!entry) {
      entry = { pending: null, revision: 0, tail: Promise.resolve(), timer: null };
      projects.set(projectId, entry);
    }
    entry.pending = JSON.parse(JSON.stringify(tracks));
    entry.revision += 1;
    clearTimeout(entry.timer);
    entry.timer = setTimeout(() => { flush(projectId).catch(() => {}); }, delay);
  }

  return {
    schedule,
    flush,
    saveNow(projectId, tracks) {
      schedule(projectId, tracks);
      return flush(projectId);
    },
    flushAll() {
      return Promise.all([...projects.keys()].map(flush));
    },
  };
}

// Late results belong to the project that requested them. Preserve edits made
// while a pass/import was running and avoid duplicates if that project reopened.
export function appendProjectTracks(project, projectId, newTracks) {
  if (!project || project.id !== projectId) return null;
  const known = new Set(project.tracks.map((track) => track.id));
  return [...project.tracks, ...newTracks.filter((track) => !known.has(track.id))];
}
