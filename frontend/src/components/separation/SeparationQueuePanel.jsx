import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, XCircle, Ban, Loader2, X, Clock, Sliders, FolderOpen, Bell, BellOff, Play, Trash2 } from "lucide-react";
import toast from "react-hot-toast";
import { separationAPI } from "../../api/index.js";
import { formatSpan, formatClock, MODEL_LABELS } from "./separationFormat.js";
import { getNotifyEnabled, setNotifyEnabled, notificationsSupported } from "../../utils/useSeparationAlerts.js";
import { useAudioPlayer } from "../../contexts/AudioPlayerContext";
import { BACKEND_URL } from "../../config";
import { useLanguage } from "../../i18n/LanguageContext";

const POLL_MS = 2000;

// What is running, what is waiting, and what just finished — with a Cancel button for the first two.
export const SeparationQueuePanel = ({ onSendToStudio, onSeparateAgain }) => {
  const { t } = useLanguage();
  const [queue, setQueue] = useState({ running: null, waiting: [], recent: [] });
  const [now, setNow] = useState(() => Date.now() / 1000);
  const [cancelling, setCancelling] = useState({});
  const [notifyOn, setNotifyOn] = useState(getNotifyEnabled);
  const { playTrack, currentTrack, isPlaying } = useAudioPlayer();

  const load = useCallback(async () => {
    try {
      const res = await separationAPI.getQueue();
      setQueue(res.data);
    } catch {
      /* the next poll will try again */
    }
  }, []);

  useEffect(() => {
    load();
    const poll = setInterval(load, POLL_MS);
    const tick = setInterval(() => setNow(Date.now() / 1000), 1000);
    return () => {
      clearInterval(poll);
      clearInterval(tick);
    };
  }, [load]);

  const cancel = async (job) => {
    setCancelling((c) => ({ ...c, [job.task_id]: true }));
    try {
      await separationAPI.cancel(job.task_id);
      toast.success(job.status === "processing" ? t("sep.queueStopping") : t("sep.queueRemoved"));
      await load();
    } catch {
      toast.error(t("sep.queueCancelErr"));
    } finally {
      setCancelling((c) => ({ ...c, [job.task_id]: false }));
    }
  };

  const clearFinished = async () => {
    try {
      await separationAPI.clearFinished();
      await load();
    } catch {
      toast.error(t("sep.queueClearErr"));
    }
  };

  const { running, waiting, recent } = queue;
  if (!running && waiting.length === 0 && recent.length === 0) return null;

  const modelName = (job) => MODEL_LABELS[job.model] || job.model || "";
  const waitTotal = waiting.reduce((sum, job) => sum + (job.estimate_seconds || 0), 0);
  const runningLeft = running?.estimate_seconds && running.started_at
    ? Math.max(0, running.estimate_seconds - (now - running.started_at))
    : null;

  return (
    <section className="rounded-2xl border border-white/10 bg-dark-900/60 p-4 shadow-xl" aria-label={t("sep.queueAria")}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-2 text-[10px] font-black uppercase tracking-widest text-gray-500">
          {t("sep.queueTitle")}
          {notificationsSupported() && (
            <button
              type="button"
              onClick={async () => {
                const next = await setNotifyEnabled(!notifyOn);
                setNotifyOn(next);
                toast(next ? t("sep.notifyOnToast") : t("sep.notifyOffToast"));
              }}
              className={`flex h-6 items-center gap-1 rounded-full border px-2 text-[10px] font-bold normal-case tracking-normal cursor-pointer ${notifyOn ? "border-primary-400/40 bg-primary-500/15 text-primary-200" : "border-white/10 text-gray-400 hover:text-white"}`}
              title={t("sep.notifyDoneTitle")}
              aria-pressed={notifyOn}
            >
              {notifyOn ? <Bell className="h-3 w-3" /> : <BellOff className="h-3 w-3" />}
              {t("sep.notifyDone")}
            </button>
          )}
        </p>
        {(running || waiting.length > 0) && (
          <span className="flex items-center gap-1.5 text-xs text-gray-400">
            <Clock className="h-3.5 w-3.5" />
            {running ? t("sep.queueOneRunning") : ""}
            {running && waiting.length ? " · " : ""}
            {waiting.length ? t("sep.queueWaitingCount", { count: waiting.length }) : ""}
            {runningLeft !== null || waitTotal
              ? t("sep.queueAboutUntilDone", { time: formatSpan((runningLeft || 0) + waitTotal) })
              : ""}
          </span>
        )}
      </div>

      {running && (
        <div className="rounded-xl border border-primary-500/30 bg-primary-500/5 p-3">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="flex items-center gap-2 truncate text-sm font-bold text-white" title={running.filename}>
                <Loader2 className="h-4 w-4 shrink-0 animate-spin text-primary-300" />
                <span className="truncate">{running.filename}</span>
              </p>
              <p className="mt-0.5 truncate text-xs text-gray-400" title={running.current_step}>
                {modelName(running)} · {running.current_step || t("sep.queueWorking")}
              </p>
            </div>
            <button
              type="button"
              onClick={() => cancel(running)}
              disabled={cancelling[running.task_id]}
              className="flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-red-500/30 bg-red-600/15 px-3 text-xs font-bold text-red-300 hover:bg-red-600/30 disabled:opacity-50 cursor-pointer"
              title={t("sep.queueStopTitle")}
            >
              <X className="h-3.5 w-3.5" /> {t("sep.cancel")}
            </button>
          </div>
          <div className="mt-2 h-2 overflow-hidden rounded-full bg-dark-700">
            <div className="h-full bg-gradient-to-r from-primary-500 to-emerald-400 transition-all" style={{ width: `${Math.min(100, running.progress || 0)}%` }} />
          </div>
          <div className="mt-1 flex justify-between font-mono text-[11px] text-gray-500">
            <span>
              {Math.round(running.progress || 0)}%
              {running.started_at ? t("sep.queueRunningTime", { time: formatClock(now - running.started_at) }) : ""}
            </span>
            <span>{runningLeft !== null ? t("sep.queueAboutLeft", { time: formatSpan(runningLeft) }) : ""}</span>
          </div>
        </div>
      )}

      {waiting.length > 0 && (
        <ul className="mt-2 space-y-1.5">
          {waiting.map((job) => (
            <li key={job.task_id} className="flex items-center justify-between gap-3 rounded-lg bg-dark-800/70 px-3 py-2">
              <div className="flex min-w-0 items-center gap-2.5">
                <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-dark-700 font-mono text-[11px] font-bold text-gray-300">
                  {job.position}
                </span>
                <div className="min-w-0">
                  <p className="truncate text-xs font-semibold text-gray-200" title={job.filename}>{job.filename}</p>
                  <p className="text-[11px] text-gray-500">
                    {modelName(job)}
                    {job.estimate_seconds ? t("sep.queueAboutEst", { time: formatSpan(job.estimate_seconds) }) : ""}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => cancel(job)}
                disabled={cancelling[job.task_id]}
                className="grid h-7 w-7 shrink-0 place-items-center rounded-md text-gray-400 hover:bg-red-600/20 hover:text-red-300 disabled:opacity-50 cursor-pointer"
                title={t("sep.queueRemoveTitle")}
                aria-label={t("sep.queueRemoveAria", { name: job.filename })}
              >
                <X className="h-4 w-4" />
              </button>
            </li>
          ))}
        </ul>
      )}

      {recent.length > 0 && (
        <div className="mt-3">
          <div className="mb-1.5 flex items-center justify-between">
            <p className="text-[10px] font-black uppercase tracking-widest text-gray-600">{t("sep.recentlyFinished")}</p>
            <button
              type="button"
              onClick={clearFinished}
              className="flex h-6 items-center gap-1 rounded-md px-2 text-[11px] font-bold text-gray-400 hover:bg-white/10 hover:text-white cursor-pointer"
              title={t("sep.clearFinishedTitle")}
            >
              <Trash2 className="h-3 w-3" /> {t("sep.clear")}
            </button>
          </div>
          <ul className="space-y-1">
            {recent.map((job) => {
              const done = job.status === "completed";
              const Icon = done ? CheckCircle2 : job.status === "cancelled" ? Ban : XCircle;
              const color = done ? "text-emerald-400" : job.status === "cancelled" ? "text-gray-500" : "text-red-400";
              return (
                <li key={job.task_id} className="flex items-center justify-between gap-3 rounded-lg px-3 py-1.5 hover:bg-white/5">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <Icon className={`h-4 w-4 shrink-0 ${color}`} />
                    <span className="truncate text-xs text-gray-300" title={job.filename}>{job.filename}</span>
                    <span className="shrink-0 text-[11px] text-gray-500">
                      {modelName(job)}
                      {done && job.processing_time ? t("sep.tookTime", { time: formatSpan(job.processing_time) }) : ""}
                      {!done ? ` · ${job.status}` : ""}
                    </span>
                  </div>
                  {done && (
                    <div className="flex shrink-0 gap-1">
                      {job.file_path && onSeparateAgain && (
                        <select
                          value=""
                          onChange={(e) => e.target.value && onSeparateAgain(job, e.target.value)}
                          className="h-7 cursor-pointer rounded-md border border-emerald-400/30 bg-dark-800 px-1.5 text-[11px] font-bold text-emerald-300 outline-none hover:bg-emerald-400/10"
                          title={t("sep.tryAnotherModelTitle")}
                          aria-label={t("sep.tryAnotherModelAria", { name: job.filename })}
                        >
                          <option value="">{t("sep.tryAnotherModelPlaceholder")}</option>
                          {Object.entries(MODEL_LABELS)
                            .filter(([id]) => id !== job.model)
                            .map(([id, label]) => (
                              <option key={id} value={id}>{label}</option>
                            ))}
                        </select>
                      )}
                      {[
                        { path: job.result_files?.[0], label: t("sep.playVocals"), badge: "VOCALS", type: "vocal" },
                        { path: job.instrumental_file, label: t("sep.playInstrumental"), badge: "INSTRUMENTAL", type: "instrumental" },
                      ].filter((tr) => tr.path).map((tr) => {
                        const playing = currentTrack?.path === tr.path && isPlaying;
                        return (
                          <button
                            key={tr.badge}
                            type="button"
                            onClick={() => playTrack({
                              url: `${BACKEND_URL}/api/media/stream?path=${encodeURIComponent(tr.path)}`,
                              title: tr.path.split(/[\\/]/).pop(),
                              path: tr.path,
                              type: tr.type,
                              badge: tr.badge,
                            })}
                            className="flex h-7 items-center gap-1 rounded-md border border-emerald-400/30 px-2 text-[11px] font-bold text-emerald-300 hover:bg-emerald-400/15 cursor-pointer"
                            title={tr.label}
                            aria-label={`${tr.label}: ${job.filename}`}
                          >
                            <Play className="h-3.5 w-3.5" /> {playing ? t("sep.playing") : tr.badge === "VOCALS" ? t("sep.vocalsShort") : t("sep.musicShort")}
                          </button>
                        );
                      })}
                      {job.result_files?.[0] && onSendToStudio && (
                        <button
                          type="button"
                          onClick={() => onSendToStudio(job.result_files[0])}
                          className="flex h-7 items-center gap-1 rounded-md border border-primary-400/30 px-2 text-[11px] font-bold text-primary-300 hover:bg-primary-400/15 cursor-pointer"
                          title={t("sep.openStudioTitle")}
                        >
                          <Sliders className="h-3.5 w-3.5" /> {t("sep.studioShort")}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => { window.location.hash = "#/library"; }}
                        className="flex h-7 items-center gap-1 rounded-md border border-white/10 px-2 text-[11px] font-bold text-gray-300 hover:bg-white/10 cursor-pointer"
                        title={t("sep.showInLibraryTitle")}
                      >
                        <FolderOpen className="h-3.5 w-3.5" /> {t("sep.libraryShort")}
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </section>
  );
};
