import { useEffect, useRef, useState } from "react";
import axios from "axios";
import { Download, ListTodo, Plus, Play, Trash2, X } from "lucide-react";
import { BACKEND_URL } from "../../../config";

const API = `${BACKEND_URL}/api/studio-export-jobs`;
const TERMINAL = new Set(["completed", "failed", "cancelled"]);
const snapshot = tracks => tracks.map(({ id, name, volume, pan, muted, solo, cuts }) => ({ id, name, volume: volume ?? 1, pan: pan ?? 0, muted: !!muted, solo: !!solo, cuts: cuts || [] }));
const message = error => typeof error.response?.data?.detail === "string" ? error.response.data.detail : "Could not update the export queue. Please try again.";

export function BatchExportModal({ show, onClose, activeProject, projects }) {
  const [sourceId, setSourceId] = useState(activeProject?.id || "");
  const [format, setFormat] = useState("mp3");
  const [bitrate, setBitrate] = useState(256);
  const [trimSilence, setTrimSilence] = useState(false);
  const [drafts, setDrafts] = useState([]);
  const [jobs, setJobs] = useState([]);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const sequence = useRef(0);
  const dialogRef = useRef(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (show) dialog?.showModal();
    return () => dialog?.close();
  }, [show]);

  useEffect(() => { setSourceId(activeProject?.id || ""); }, [activeProject?.id]);
  useEffect(() => {
    if (!show) return;
    let stopped = false;
    let timer;
    const controller = new AbortController();
    const poll = async () => {
      if (document.hidden) { timer = setTimeout(poll, 2500); return; }
      const request = ++sequence.current;
      try {
        const response = await axios.get(API, { signal: controller.signal });
        if (!stopped && request === sequence.current) { setJobs(response.data.jobs); setError(""); }
      } catch (err) { if (!stopped) setError(message(err)); }
      if (!stopped) timer = setTimeout(poll, 2000);
    };
    poll();
    return () => { stopped = true; clearTimeout(timer); controller.abort(); };
  }, [show]);

  const addDraft = async () => {
    setBusy("add"); setError("");
    try {
      const project = sourceId === activeProject?.id ? activeProject : (await axios.get(`${BACKEND_URL}/api/project/${sourceId}`)).data.project;
      if (!project?.tracks?.length) throw new Error("No tracks");
      setDrafts(previous => [...previous, { draftId: crypto.randomUUID(), project_id: project.id, project_name: project.name, tracks: structuredClone(snapshot(project.tracks)), format, bitrate, trim_silence: trimSilence }]);
    } catch (err) { setError(err.message === "No tracks" ? "This project has no tracks to export." : message(err)); }
    finally { setBusy(""); }
  };
  const prepare = async () => {
    setBusy("prepare"); setError("");
    ++sequence.current;
    try {
      await axios.post(API, { jobs: drafts.map(({ draftId: _draftId, project_name: _projectName, ...spec }) => spec) });
      setDrafts([]);
      setJobs((await axios.get(API)).data.jobs);
    } catch (err) { setError(message(err)); }
    finally { setBusy(""); }
  };
  const action = async path => {
    setBusy(path); setError("");
    ++sequence.current;
    try {
      await axios.post(`${API}/${path}`);
      setJobs((await axios.get(API)).data.jobs);
    } catch (err) { setError(message(err)); }
    finally { setBusy(""); }
  };

  if (!show) return null;
  const pending = jobs.filter(job => !TERMINAL.has(job.status));
  const queued = jobs.filter(job => job.status === "queued");
  return <dialog ref={dialogRef} className="studio-batch-backdrop" aria-label="Batch audio exports" onCancel={event => { event.preventDefault(); onClose(); }}>
    <section className="studio-batch-modal" role="dialog" aria-modal="true" aria-label="Batch audio exports" onKeyDown={event => { if (event.key === "Escape") { event.stopPropagation(); onClose(); } }}>
      <header><div><h2><ListTodo size={19} /> Batch audio exports</h2><p>Prepare exports, then start the queue. You can keep editing while jobs run.</p></div><button onClick={onClose} aria-label="Close batch exports" autoFocus><X size={18} /></button></header>
      {error && <p className="studio-batch-error" role="alert">{error}</p>}
      <div className="studio-batch-builder">
        <label>Project<select aria-label="Export project" value={sourceId} onChange={event => setSourceId(event.target.value)}>{!sourceId && <option value="">Select a project</option>}{projects.map(project => <option key={project.id} value={project.id}>{project.name}</option>)}</select></label>
        <label>Format<select aria-label="Export format" value={format} onChange={event => setFormat(event.target.value)}><option value="mp3">MP3</option><option value="aac">AAC (.m4a)</option><option value="wav">WAV</option></select></label>
        <label>Bitrate<select aria-label="Export bitrate" value={bitrate} disabled={format === "wav"} onChange={event => setBitrate(Number(event.target.value))}>{[128, 192, 256, 320].map(value => <option key={value} value={value}>{value} kbps</option>)}</select></label>
        <button onClick={addDraft} disabled={!!busy || !sourceId || drafts.length >= 50}><Plus size={15} /> {busy === "add" ? "Adding…" : "Add export"}</button>
      </div>
      <label className="studio-batch-trim"><input type="checkbox" checked={trimSilence} onChange={event => setTrimSilence(event.target.checked)} /> Trim silence in this export</label>
      <p className="studio-batch-hint">Uses the same silence trimming as separation: 1 second of padding and 30 ms fades. Changes export duration; your source tracks and video stay intact.</p>
      <div className="studio-batch-drafts"><div className="studio-batch-section"><strong>Prepared list · {drafts.length}</strong><button onClick={prepare} disabled={!!busy || !drafts.length}>{busy === "prepare" ? "Preparing…" : "Prepare queue"}</button></div>
        {!drafts.length && <p className="studio-batch-hint">Add projects or several formats of the same mix. Settings are captured when added.</p>}
        {drafts.map(draft => <div className="studio-batch-row" key={draft.draftId}><div><strong>{draft.project_name}</strong><span>{draft.format.toUpperCase()}{draft.format !== "wav" && ` · ${draft.bitrate} kbps`}{draft.trim_silence && " · Trim silence"}</span></div><button aria-label={`Remove prepared ${draft.format} export of ${draft.project_name}`} disabled={!!busy} onClick={() => setDrafts(previous => previous.filter(item => item.draftId !== draft.draftId))}><Trash2 size={14} /></button></div>)}
      </div>
      <div className="studio-batch-section"><strong>Export queue · {pending.length} pending</strong><div><button onClick={() => action("cancel-all")} disabled={!!busy || !pending.length}>Cancel pending</button><button className="studio-batch-start" onClick={() => action("start")} disabled={!!busy || !queued.length}><Play size={13} /> Start queue</button></div></div>
      <div className="studio-batch-jobs">
        {!jobs.length && <p className="studio-batch-hint">No export jobs yet.</p>}
        {[...jobs].reverse().map(job => <div className="studio-batch-row" key={job.id}><div><strong>{job.project_name}</strong><span>{job.format.toUpperCase()}{job.format !== "wav" && ` · ${job.bitrate} kbps`}{job.trim_silence && " · Trim silence"}</span><span className={`studio-job-status studio-job-${job.status}`}>{job.status} · {job.stage}{job.removed_seconds > 0 && ` · ${job.removed_seconds.toFixed(1)}s removed`}</span>{job.error && <span className="studio-batch-error">{job.error}</span>}</div><div>{job.status === "completed" && job.output_url && <a href={`${BACKEND_URL}${job.output_url}`} download={job.filename} target="_blank" rel="noreferrer"><Download size={14} /> Download</a>}{!TERMINAL.has(job.status) && <button disabled={!!busy || job.status === "cancelling"} onClick={() => action(`${job.id}/cancel`)}>Cancel</button>}</div></div>)}
      </div>
      <footer>Jobs run one at a time. Closing this window keeps the queue running. Active jobs stop at the next safe processing point when cancelled.</footer>
    </section>
  </dialog>;
}
