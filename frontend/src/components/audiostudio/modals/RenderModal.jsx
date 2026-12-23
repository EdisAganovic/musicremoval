import { useEffect, useRef, useState } from "react";
import axios from "axios";
import { X, Play, FolderOpen, Film, Music, CheckCircle2, AlertTriangle, Loader2 } from "lucide-react";
import { BACKEND_URL } from "../../../config";
import { libraryAPI } from "../../../api/index.js";
import { useLanguage } from "../../../i18n/LanguageContext";

// One Render: the mix as MP3, plus MP4 with the video cut to match the Cut-time edits.
export function RenderModal({ open, onClose, project, cutCount, flush }) {
  const { t } = useLanguage();
  const [job, setJob] = useState(null);
  const [error, setError] = useState(null);
  const timer = useRef(null);
  const openRef = useRef(open);
  const projectIdRef = useRef(project?.id);
  const hasVideo = !!project?.video_file;

  useEffect(() => { openRef.current = open; }, [open]);
  useEffect(() => { projectIdRef.current = project?.id; }, [project?.id]);
  useEffect(() => () => clearInterval(timer.current), []);
  useEffect(() => { if (!open) { clearInterval(timer.current); } }, [open]);
  useEffect(() => {
    clearInterval(timer.current);
    setJob(null);
    setError(null);
  }, [project?.id]);

  if (!open || !project) return null;
  const running = job?.status === "running";

  const start = async () => {
    const activeId = project.id;
    setError(null);
    setJob({ status: "running", stage: "mix", progress: 0 });
    try {
      await flush();
      if (!openRef.current || projectIdRef.current !== activeId) return;
      const { data } = await axios.post(`${BACKEND_URL}/api/project/${activeId}/render`);
      if (!openRef.current || projectIdRef.current !== activeId) return;
      clearInterval(timer.current);
      timer.current = setInterval(async () => {
        if (!openRef.current || projectIdRef.current !== activeId) {
          clearInterval(timer.current);
          return;
        }
        try {
          const res = await axios.get(`${BACKEND_URL}/api/project/render/${data.job_id}`);
          if (!openRef.current || projectIdRef.current !== activeId) return;
          setJob(res.data);
          if (res.data.status !== "running") clearInterval(timer.current);
        } catch (err) {
          clearInterval(timer.current);
          if (projectIdRef.current === activeId) {
            setJob(null);
            setError(err?.response?.data?.detail || err.message);
          }
        }
      }, 700);
    } catch (err) {
      if (projectIdRef.current === activeId) {
        setJob(null);
        setError(err?.response?.data?.detail || err.message);
      }
    }
  };

  const files = job?.result?.files || [];
  const took = job?.finished_at && job?.started_at ? Math.round(job.finished_at - job.started_at) : null;
  const failed = job?.status === "failed" || error;

  return (
    <div className="fixed inset-0 z-[200] bg-black/70 flex items-center justify-center p-4" onClick={() => !running && onClose()}>
      <div role="dialog" aria-label={t("st.render.title")} className="w-full max-w-lg bg-[#0d1424] border border-gray-700 rounded-2xl shadow-2xl p-5 text-gray-200" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-base font-bold">{t("st.render.title")} · {project.name}</h2>
          <button onClick={onClose} disabled={running} className="p-1 rounded hover:bg-white/5 disabled:opacity-40" aria-label={t("st.render.close")}><X className="w-4 h-4" /></button>
        </div>
        <p className="text-sm text-gray-400 mb-3">{t("st.render.what")}</p>
        <ul className="text-sm space-y-1.5 mb-3">
          <li className="flex items-center gap-2"><Music className="w-4 h-4 text-emerald-400" />{t("st.render.outMp3")}</li>
          {hasVideo && <li className="flex items-center gap-2"><Film className="w-4 h-4 text-purple-400" />
            {cutCount ? t("st.render.outMp4Cut", { n: cutCount }) : t("st.render.outMp4")}</li>}
        </ul>
        <p className="text-xs text-gray-500 mb-4">{t("st.render.saveTo")}</p>

        {job && (
          <div className="mb-4">
            <div className="flex items-center justify-between text-xs mb-1.5">
              <span className="flex items-center gap-1.5 font-semibold">
                {running && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {job.status === "completed" && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />}
                {job.status === "completed" ? t("st.render.done") : job.status === "failed" ? t("st.render.failed") : t(`st.render.stage.${job.stage || "mix"}`)}
                {took !== null && job.status === "completed" && <span className="text-gray-500 font-normal">· {t("st.render.took", { s: took })}</span>}
              </span>
              <span className="tabular-nums text-gray-400">{Math.round((job.progress || 0) * 100)}%</span>
            </div>
            <div className="h-2 rounded-full bg-gray-800 overflow-hidden">
              <div className={`h-full transition-all ${job.status === "failed" ? "bg-red-500" : "bg-[#efbe62]"}`} style={{ width: `${Math.round((job.progress || 0) * 100)}%` }} />
            </div>
          </div>
        )}

        {failed && (
          <div className="mb-4 p-2.5 rounded-lg bg-red-500/10 border border-red-500/30 text-xs text-red-300 flex gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" /><span className="break-words">{job?.error || error}</span>
          </div>
        )}

        {files.length > 0 && (
          <ul className="mb-4 space-y-1.5">
            {files.map((f) => (
              <li key={f} className="flex items-center gap-2 text-sm bg-white/5 rounded-lg px-2.5 py-2">
                {f.endsWith(".mp4") ? <Film className="w-4 h-4 text-purple-400 shrink-0" /> : <Music className="w-4 h-4 text-emerald-400 shrink-0" />}
                <span className="truncate flex-1" title={f}>{f.split(/[/\\]/).pop()}</span>
                <button onClick={() => libraryAPI.openFile(f).catch(() => {})} className="p-1.5 rounded hover:bg-white/10" title={t("st.render.play")} aria-label={t("st.render.play")}><Play className="w-4 h-4" /></button>
              </li>
            ))}
          </ul>
        )}

        <div className="flex items-center justify-end gap-2">
          {files.length > 0 && (
            <button onClick={() => libraryAPI.openFolder("nomusic").catch(() => {})} className="px-3 py-2 rounded-lg border border-gray-700 text-sm font-semibold flex items-center gap-1.5 hover:bg-white/5">
              <FolderOpen className="w-4 h-4" />{t("st.render.openFolder")}
            </button>
          )}
          <button onClick={start} disabled={running} className="px-4 py-2 rounded-lg bg-[#efbe62] hover:bg-[#f8cc7c] disabled:opacity-50 text-[#221a0c] text-sm font-bold">
            {job && !running ? t("st.render.again") : t("st.render.start")}
          </button>
        </div>
      </div>
    </div>
  );
}
