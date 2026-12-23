import { useEffect, useRef, useState } from "react";
import axios from "axios";
import { Download, ListTodo, Plus, Play, Trash2, X } from "lucide-react";
import { BACKEND_URL } from "../../../config";
import { useLanguage } from "../../../i18n/LanguageContext";
import { translate } from "../../../i18n";

const API = `${BACKEND_URL}/api/studio-export-jobs`;
const TERMINAL = new Set(["completed", "failed", "cancelled"]);
const snapshot = tracks => tracks.map(({ id, name, volume, pan, muted, solo, cuts, clips, timeline_duration }) => ({ id, name, volume: volume ?? 1, pan: pan ?? 0, muted: !!muted, solo: !!solo, cuts: cuts || [], clips: clips ?? null, timeline_duration }));
const message = error => typeof error.response?.data?.detail === "string" ? error.response.data.detail : translate("st.batch.errUpdate");

export function BatchExportModal({ show, onClose, activeProject, projects }) {
  const { t } = useLanguage();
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
      const draftId = (typeof crypto !== 'undefined' && crypto.randomUUID)
        ? crypto.randomUUID()
        : `draft_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
      setDrafts(previous => [...previous, { draftId, project_id: project.id, project_name: project.name, tracks: structuredClone(snapshot(project.tracks)), format, bitrate, trim_silence: trimSilence }]);
    } catch (err) { setError(err.message === "No tracks" ? t("st.batch.errNoTracks") : message(err)); }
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
  return <dialog ref={dialogRef} className="studio-batch-backdrop" aria-label={t("st.batch.aria")} onCancel={event => { event.preventDefault(); onClose(); }}>
    <section className="studio-batch-modal" role="dialog" aria-modal="true" aria-label={t("st.batch.aria")} onKeyDown={event => { if (event.key === "Escape") { event.stopPropagation(); onClose(); } }}>
      <header><div><h2><ListTodo size={19} /> {t("st.batch.title")}</h2><p>{t("st.batch.subtitle")}</p></div><button onClick={onClose} aria-label={t("st.batch.closeAria")} autoFocus><X size={18} /></button></header>
      {error && <p className="studio-batch-error" role="alert">{error}</p>}
      <div className="studio-batch-builder">
        <label>{t("st.batch.project")}<select aria-label={t("st.batch.project")} value={sourceId} onChange={event => setSourceId(event.target.value)}>{!sourceId && <option value="">{t("st.batch.selectProject")}</option>}{projects.map(project => <option key={project.id} value={project.id}>{project.name}</option>)}</select></label>
        <label>{t("st.batch.format")}<select aria-label={t("st.batch.format")} value={format} onChange={event => setFormat(event.target.value)}><option value="mp3">MP3</option><option value="aac">AAC (.m4a)</option><option value="wav">WAV</option></select></label>
        <label>{t("st.batch.bitrate")}<select aria-label={t("st.batch.bitrate")} value={bitrate} disabled={format === "wav"} onChange={event => setBitrate(Number(event.target.value))}>{[128, 192, 256, 320].map(value => <option key={value} value={value}>{value} kbps</option>)}</select></label>
        <button onClick={addDraft} disabled={!!busy || !sourceId || drafts.length >= 50}><Plus size={15} /> {busy === "add" ? t("st.batch.adding") : t("st.batch.addExport")}</button>
      </div>
      <label className="studio-batch-trim"><input type="checkbox" checked={trimSilence} onChange={event => setTrimSilence(event.target.checked)} /> {t("st.batch.trimSilence")}</label>
      <p className="studio-batch-hint">{t("st.batch.trimHint")}</p>
      <div className="studio-batch-drafts"><div className="studio-batch-section"><strong>{t("st.batch.preparedList", { count: drafts.length })}</strong><button onClick={prepare} disabled={!!busy || !drafts.length}>{busy === "prepare" ? t("st.batch.preparing") : t("st.batch.prepareQueue")}</button></div>
        {!drafts.length && <p className="studio-batch-hint">{t("st.batch.draftsEmpty")}</p>}
        {drafts.map(draft => <div className="studio-batch-row" key={draft.draftId}><div><strong>{draft.project_name}</strong><span>{draft.format.toUpperCase()}{draft.format !== "wav" && ` · ${draft.bitrate} kbps`}{draft.trim_silence && ` · ${t("st.batch.trimSilence")}`}</span></div><button aria-label={`Remove prepared ${draft.format} export of ${draft.project_name}`} disabled={!!busy} onClick={() => setDrafts(previous => previous.filter(item => item.draftId !== draft.draftId))}><Trash2 size={14} /></button></div>)}
      </div>
      <div className="studio-batch-section"><strong>{t("st.batch.exportQueue", { count: pending.length })}</strong><div><button onClick={() => action("cancel-all")} disabled={!!busy || !pending.length}>{t("st.batch.cancelPending")}</button><button className="studio-batch-start" onClick={() => action("start")} disabled={!!busy || !queued.length}><Play size={13} /> {t("st.batch.startQueue")}</button></div></div>
      <div className="studio-batch-jobs">
        {!jobs.length && <p className="studio-batch-hint">{t("st.batch.noJobs")}</p>}
        {[...jobs].reverse().map(job => <div className="studio-batch-row" key={job.id}><div><strong>{job.project_name}</strong><span>{job.format.toUpperCase()}{job.format !== "wav" && ` · ${job.bitrate} kbps`}{job.trim_silence && ` · ${t("st.batch.trimSilence")}`}</span><span className={`studio-job-status studio-job-${job.status}`}>{job.status} · {job.stage}{job.removed_seconds > 0 && t("st.batch.removedSec", { sec: job.removed_seconds.toFixed(1) })}</span>{job.error && <span className="studio-batch-error">{job.error}</span>}</div><div>{job.status === "completed" && job.output_url && <a href={`${BACKEND_URL}${job.output_url}`} download={job.filename} target="_blank" rel="noreferrer"><Download size={14} /> {t("st.batch.download")}</a>}{!TERMINAL.has(job.status) && <button disabled={!!busy || job.status === "cancelling"} onClick={() => action(`${job.id}/cancel`)}>{t("st.batch.cancel")}</button>}</div></div>)}
      </div>
      <footer>{t("st.batch.footer")}</footer>
    </section>
  </dialog>;
}
