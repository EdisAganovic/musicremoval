import { useState } from "react";
import { ChevronDown, Scissors, ListPlus, X, Loader2, AlertCircle } from "lucide-react";
import { clipRange, formatBytes, formatClock } from "./downloadOptionsLogic.js";
import { useLanguage } from "../../i18n/LanguageContext.jsx";

const AUDIO_CHOICE_IDS = ["original", "mp3", "flac", "wav"];

const fieldClass = "h-8 rounded-lg border border-white/10 bg-dark-800 px-2.5 text-xs text-white outline-none focus:border-primary-500/60";

export const DownloadOptions = ({ format, opts, setOpts, videoInfo, hideClip = false }) => {
  const { t } = useLanguage();
  const [open, setOpen] = useState(false);
  const duration = videoInfo?.duration_seconds || 0;
  const clip = clipRange(opts, duration);
  const estimates = videoInfo?.audio_estimates || {};

  return (
    <div className="mt-3 space-y-2">
      {format === "audio" && (
        <div role="group" aria-label={t("dl.audioFormatGroup")} className="flex flex-wrap items-center gap-1.5">
          <span className="pr-1 text-[10px] font-black uppercase tracking-widest text-gray-500">{t("dl.audioFormatGroup")}</span>
          {AUDIO_CHOICE_IDS.map((id) => {
            const active = opts.audioFormat === id;
            const size = estimates[id];
            return (
              <button
                key={id}
                type="button"
                onClick={() => setOpts({ audioFormat: id })}
                aria-pressed={active}
                title={t(`dl.audioChoice.${id}Hint`)}
                className={`flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-bold transition cursor-pointer ${
                  active ? "border-primary-400/60 bg-primary-500/20 text-primary-100" : "border-white/10 bg-dark-800 text-gray-400 hover:text-white"
                }`}
              >
                {t(`dl.audioChoice.${id}`)}
                {size ? <span className="font-mono text-[10px] text-gray-500">~{formatBytes(size)}</span> : null}
              </button>
            );
          })}
        </div>
      )}

      {!hideClip && (
      <div className="space-y-2 rounded-xl border border-white/5 bg-dark-800/50 p-3">
        <label className="flex items-center gap-2 text-xs text-gray-300">
          <input type="checkbox" checked={opts.clipOn} onChange={(e) => setOpts({ clipOn: e.target.checked })} className="accent-primary-500" />
          <Scissors className="h-3.5 w-3.5 text-gray-400" />
          {t("dl.clipToggle")}
        </label>
        {opts.clipOn && (
          <div className="flex flex-wrap items-center gap-2 pl-6">
            <input value={opts.clipStart} onChange={(e) => setOpts({ clipStart: e.target.value })} placeholder={t("dl.clipFromPlaceholder")} className={`${fieldClass} w-24`} aria-label={t("dl.clipStartAria")} />
            <span className="text-xs text-gray-500">{t("dl.clipTo")}</span>
            <input value={opts.clipEnd} onChange={(e) => setOpts({ clipEnd: e.target.value })} placeholder={duration ? t("dl.clipEndTo", { time: formatClock(duration) }) : t("dl.clipEndPlaceholder")} className={`${fieldClass} w-24`} aria-label={t("dl.clipEndAria")} />
            {clip.error ? (
              <span className="flex items-center gap-1 text-[11px] text-amber-300"><AlertCircle className="h-3 w-3" />{clip.error}</span>
            ) : (
              <span className="text-[11px] text-gray-500">{t("dl.clipSummary", { duration: formatClock(clip.end - clip.start) })}</span>
            )}
          </div>
        )}
      </div>
      )}

      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex items-center gap-1.5 text-xs font-bold text-gray-400 hover:text-white cursor-pointer"
      >
        <ChevronDown className={`h-3.5 w-3.5 transition ${open ? "rotate-180" : ""}`} />
        {t("dl.moreOptions")}
        <span className="font-normal text-gray-600">
          {[opts.embed ? t("dl.tagSummary") : null, opts.nameMode !== "default" ? t("dl.customNameSummary") : null].filter(Boolean).join(" · ")}
        </span>
      </button>

      {open && (
        <div className="space-y-3 rounded-xl border border-white/5 bg-dark-800/50 p-3">
          <label className="flex items-start gap-2 text-xs text-gray-300">
            <input type="checkbox" checked={opts.embed} onChange={(e) => setOpts({ embed: e.target.checked })} className="mt-0.5 accent-primary-500" />
            <span>
              {t("dl.embedTitle")}
              <span className="block text-[11px] text-gray-500">
                {t("dl.embedDesc")}
              </span>
            </span>
          </label>

          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[10px] font-black uppercase tracking-widest text-gray-500">{t("dl.fileNameLabel")}</span>
            <select value={opts.nameMode} onChange={(e) => setOpts({ nameMode: e.target.value })} className={fieldClass}>
              <option value="default">{t("dl.nameDefault")}</option>
              <option value="channel_title">{t("dl.nameChannelTitle")}</option>
              <option value="date_title">{t("dl.nameDateTitle")}</option>
              <option value="custom">{t("dl.nameCustom")}</option>
            </select>
            {opts.nameMode === "custom" && (
              <input
                value={opts.nameCustom}
                onChange={(e) => setOpts({ nameCustom: e.target.value })}
                placeholder="{channel} - {title}"
                className={`${fieldClass} w-56`}
                aria-label={t("dl.customNameAria")}
                title={t("dl.customNameTitle")}
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export const SupportedSites = () => {
  const { t } = useLanguage();
  return (
    <p className="mt-2 rounded-lg border border-amber-500/20 bg-amber-500/10 px-3 py-2 text-[11px] leading-relaxed text-amber-200/90">
      {t("dl.supportedSites1")}
      <br />
      {t("dl.supportedSites2")}
    </p>
  );
};

// Many links, after Analyze: one row per link, then a single "Add to queue" button
export const BatchPanel = ({ rows, format, setFormat, opts, setOpts, onRemove, onAdd, busy, analyzing }) => {
  const { t } = useLanguage();
  const ready = rows.filter((r) => r.state === "ok");
  const skipped = rows.filter((r) => r.state === "dup").length;
  const failed = rows.filter((r) => r.state === "error").length;
  const badge = {
    loading: [t("dl.batchChecking"), "text-gray-400"],
    ok: [t("dl.batchReady"), "text-emerald-300"],
    dup: [t("dl.batchDup"), "text-amber-300"],
    error: [t("dl.batchProblem"), "text-red-300"],
  };
  return (
    <section className="rounded-2xl border border-white/10 bg-dark-900/60 p-4 shadow-xl" aria-label={t("dl.batchAria")}>
      <p className="mb-3 flex items-center gap-2 text-[10px] font-black uppercase tracking-widest text-gray-500">
        <ListPlus className="h-3.5 w-3.5" /> {t("dl.batchLinksCount", { count: rows.length })}
      </p>
      <ul className="max-h-72 space-y-1.5 overflow-y-auto pr-1">
        {rows.map((row) => (
          <li key={row.url} className="flex items-center gap-3 rounded-lg bg-dark-800/70 px-3 py-2">
            {row.thumbnail ? <img src={row.thumbnail} alt="" className="h-9 w-14 shrink-0 rounded object-cover" /> : <div className="h-9 w-14 shrink-0 rounded bg-dark-700" />}
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-semibold text-gray-200" title={row.title || row.url}>{row.title || row.url}</p>
              <p className={`truncate text-[11px] ${badge[row.state][1]}`} title={row.note || ""}>
                {row.state === "loading" && <Loader2 className="mr-1 inline h-3 w-3 animate-spin" />}
                {row.state === "error" ? row.note || badge.error[0] : badge[row.state][0]}
                {row.state === "ok" && row.duration ? <span className="text-gray-500"> · {row.duration}{row.uploader ? ` · ${row.uploader}` : ""}</span> : null}
              </p>
            </div>
            <button type="button" onClick={() => onRemove(row.url)} className="grid h-7 w-7 shrink-0 place-items-center rounded-md text-gray-400 hover:bg-red-600/20 hover:text-red-300 cursor-pointer" aria-label={t("dl.batchRemoveLink")}>
              <X className="h-4 w-4" />
            </button>
          </li>
        ))}
      </ul>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <div className="grid grid-cols-2 gap-1 rounded-xl bg-dark-800 p-1">
          <button type="button" onClick={() => setFormat("audio")} className={`rounded-lg px-3 py-1.5 text-xs font-bold cursor-pointer ${format === "audio" ? "bg-primary-600 text-white" : "text-gray-400 hover:text-white"}`}>{t("dl.batchAudio")}</button>
          <button type="button" onClick={() => setFormat("video")} className={`rounded-lg px-3 py-1.5 text-xs font-bold cursor-pointer ${format === "video" ? "bg-primary-600 text-white" : "text-gray-400 hover:text-white"}`}>{t("dl.batchVideo")}</button>
        </div>
      </div>
      <DownloadOptions format={format} opts={opts} setOpts={setOpts} videoInfo={null} hideClip />

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-white/5 pt-3">
        <span className="text-xs text-gray-400">
          {analyzing
            ? t("dl.batchAnalyzing")
            : `${t("dl.batchSummaryReady", { count: ready.length })}${skipped ? t("dl.batchSummarySkipped", { count: skipped }) : ""}${failed ? t("dl.batchSummaryFailed", { count: failed }) : ""}`}
        </span>
        <button
          type="button"
          onClick={onAdd}
          disabled={busy || analyzing || ready.length === 0}
          className="flex h-9 items-center gap-2 rounded-lg bg-primary-600 px-4 text-sm font-bold text-white hover:bg-primary-500 disabled:opacity-40 cursor-pointer"
        >
          {busy && <Loader2 className="h-4 w-4 animate-spin" />}
          {t("dl.batchAddBtn", { count: ready.length || "" })}
        </button>
      </div>
    </section>
  );
};
