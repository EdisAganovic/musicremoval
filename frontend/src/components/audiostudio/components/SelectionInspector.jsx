import { useEffect, useState } from "react";
import { Link2, Link2Off, Play, Repeat, Square, VolumeX, Trash2 } from "lucide-react";
import { useLanguage } from "../../../i18n/LanguageContext";

// Number box that keeps what you type until you press Enter or leave the field.
function NumField({ label, value, onCommit, step = 0.1, min = 0, max, suffix, width = 64, disabled, title }) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  const commit = () => {
    const n = parseFloat(draft);
    if (Number.isNaN(n)) return setDraft(String(value));
    const bounded = Math.max(min, max === undefined ? n : Math.min(max, n));
    onCommit(bounded);
    setDraft(String(bounded));
  };
  return (
    <label className="flex items-center gap-1.5 text-[11px] text-gray-400" title={title}>
      {label}
      <input
        type="number"
        value={draft}
        step={step}
        min={min}
        max={max}
        disabled={disabled}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
          e.stopPropagation(); // keep Space, Delete, S… for typing, not for the editor shortcuts
        }}
        style={{ width }}
        className="h-7 rounded-md border border-gray-700 bg-[#0c1014] px-1.5 text-right font-mono text-xs text-gray-100 outline-none focus:border-amber-400 disabled:opacity-40"
      />
      {suffix && <span className="text-gray-500">{suffix}</span>}
    </label>
  );
}

const btn =
  "flex h-7 items-center gap-1.5 rounded-md border px-2.5 text-[11px] font-semibold transition disabled:cursor-not-allowed disabled:opacity-40";

export function SelectionInspector({
  tracks,
  selection,
  projectDuration,
  setSelectionRange,
  deleteSelection,
  fadeOutMs,
  fadeInMs,
  setFadeOutMs,
  setFadeInMs,
  silenceSelectionOnAll,
  quickSilence,
  regionPlaying,
  playSelection,
  stopRegion,
  preRollSec,
  setPreRollSec,
}) {
  const { t } = useLanguage();
  const [lockFades, setLockFades] = useState(false);
  const [quickSeconds, setQuickSeconds] = useState(5);
  const [scope, setScope] = useState("all");

  const start = selection ? Math.min(selection.start, selection.end) : 0;
  const end = selection ? Math.max(selection.start, selection.end) : 0;
  const len = end - start;
  const maxFade = Math.max(0, Math.floor(len * 480));
  const track = selection ? tracks.find((t) => t.id === selection.trackId) : null;
  const round = (n, d = 2) => Math.round(n * 10 ** d) / 10 ** d;

  const targetIds = scope === "all" ? tracks.map((t) => t.id) : [scope];
  const setOut = (ms) => {
    setFadeOutMs(Math.round(ms));
    if (lockFades) setFadeInMs(Math.round(ms));
  };
  const setIn = (ms) => {
    setFadeInMs(Math.round(ms));
    if (lockFades) setFadeOutMs(Math.round(ms));
  };

  return (
    <div className="studio-inspector" role="group" aria-label={t("st.inspector.aria")}>
      <div className="studio-inspector-group">
        <span className="studio-inspector-title">{t("st.inspector.selection")}</span>
        <button
          type="button"
          disabled={!selection || len < 0.05}
          onClick={deleteSelection}
          className={`${btn} border-rose-500/50 text-rose-300 hover:bg-rose-500/15`}
          title={t("st.inspector.deleteSelectionTitle")}
        >
          <Trash2 className="h-3.5 w-3.5" /> {t("st.inspector.deleteSelection")}
        </button>
        {selection ? (
          <>
            <span className="max-w-[140px] truncate rounded bg-amber-500/15 px-1.5 py-0.5 text-[11px] font-semibold text-amber-300" title={track?.name}>
              {track?.name || t("st.inspector.trackFallback")}
            </span>
            <NumField label={t("st.inspector.start")} value={round(start)} step={0.05} max={Math.max(0, end - 0.05)} suffix="s" width={70} onCommit={(v) => setSelectionRange(v, end)} />
            <NumField label={t("st.inspector.end")} value={round(end)} step={0.05} min={start + 0.05} max={projectDuration} suffix="s" width={70} onCommit={(v) => setSelectionRange(start, v)} />
            <span className="font-mono text-[11px] text-gray-500">{round(len)}s</span>
            <span className="studio-inspector-sep" />
            <NumField label={t("st.inspector.fadeOut")} value={fadeOutMs} step={10} max={maxFade} suffix="ms" width={64} onCommit={setOut} title={t("st.inspector.fadeOutTitle")} />
            <button
              type="button"
              onClick={() => setLockFades((v) => !v)}
              aria-pressed={lockFades}
              className={`grid h-7 w-7 place-items-center rounded-md border transition ${lockFades ? "border-amber-400/60 bg-amber-500/20 text-amber-200" : "border-gray-700 text-gray-500 hover:text-white"}`}
              title={lockFades ? t("st.inspector.linkFadesTitleOn") : t("st.inspector.linkFadesTitleOff")}
              aria-label={t("st.inspector.linkFadesAria")}
            >
              {lockFades ? <Link2 className="h-3.5 w-3.5" /> : <Link2Off className="h-3.5 w-3.5" />}
            </button>
            <NumField label={t("st.inspector.fadeIn")} value={fadeInMs} step={10} max={maxFade} suffix="ms" width={64} onCommit={setIn} title={t("st.inspector.fadeInTitle")} />
          </>
        ) : (
          <span className="text-[11px] text-gray-500">{t("st.inspector.emptyHint")}</span>
        )}
      </div>

      <div className="studio-inspector-group">
        <span className="studio-inspector-title">{t("st.inspector.listen")}</span>
        <button
          type="button"
          disabled={!selection}
          onClick={() => playSelection(false)}
          className={`${btn} border-gray-600 text-gray-200 hover:bg-white/10`}
          title={t("st.inspector.playSelTitle")}
        >
          <Play className="h-3.5 w-3.5" /> {t("st.inspector.selection")}
        </button>
        <button
          type="button"
          disabled={!selection && !regionPlaying?.loop}
          onClick={() => (regionPlaying?.loop ? stopRegion() : playSelection(true))}
          aria-pressed={!!regionPlaying?.loop}
          className={`${btn} ${regionPlaying?.loop ? "border-amber-400/60 bg-amber-500/20 text-amber-200" : "border-gray-600 text-gray-200 hover:bg-white/10"}`}
          title={t("st.inspector.loopSelTitle")}
        >
          {regionPlaying?.loop ? <Square className="h-3.5 w-3.5" /> : <Repeat className="h-3.5 w-3.5" />} {t("st.inspector.loop")}
        </button>
        <label className="flex items-center gap-1.5 text-[11px] text-gray-400" title={t("st.inspector.preRollTitle")}>
          {t("st.inspector.preRoll")}
          <select
            value={preRollSec}
            onChange={(e) => setPreRollSec(Number(e.target.value))}
            className="h-7 rounded-md border border-gray-700 bg-[#0c1014] px-1 text-xs text-gray-200 outline-none focus:border-amber-400"
          >
            <option value={0}>{t("st.inspector.off")}</option>
            <option value={0.5}>0.5 s</option>
            <option value={1}>1 s</option>
            <option value={2}>2 s</option>
            <option value={3}>3 s</option>
          </select>
        </label>
      </div>

      <div className="studio-inspector-group">
        <span className="studio-inspector-title">{t("st.inspector.quickSilence")}</span>
        <select
          value={scope}
          onChange={(e) => setScope(e.target.value)}
          className="h-7 max-w-[150px] rounded-md border border-gray-700 bg-[#0c1014] px-1 text-xs text-gray-200 outline-none focus:border-amber-400"
          aria-label={t("st.inspector.tracksAria")}
        >
          <option value="all">{t("st.inspector.allTracks")}</option>
          {tracks.map((tr) => (
            <option key={tr.id} value={tr.id}>
              {tr.name}
            </option>
          ))}
        </select>
        <NumField label="" value={quickSeconds} step={1} min={0.1} max={Math.max(0.1, projectDuration)} suffix="s" width={56} onCommit={setQuickSeconds} />
        <button type="button" className={`${btn} border-amber-500/40 text-amber-300 hover:bg-amber-500/15`} onClick={() => quickSilence(targetIds, "start", quickSeconds)} title={t("st.inspector.silenceFirstTitle", { sec: quickSeconds })}>
          <VolumeX className="h-3.5 w-3.5" /> {t("st.inspector.start")}
        </button>
        <button type="button" className={`${btn} border-amber-500/40 text-amber-300 hover:bg-amber-500/15`} onClick={() => quickSilence(targetIds, "end", quickSeconds)} title={t("st.inspector.silenceLastTitle", { sec: quickSeconds })}>
          <VolumeX className="h-3.5 w-3.5" /> {t("st.inspector.end")}
        </button>
        <button
          type="button"
          disabled={!selection}
          className={`${btn} border-amber-500/40 text-amber-300 hover:bg-amber-500/15`}
          onClick={silenceSelectionOnAll}
          title={t("st.inspector.selAllTracksTitle")}
        >
          <VolumeX className="h-3.5 w-3.5" /> {t("st.inspector.selAllTracks")}
        </button>
      </div>
    </div>
  );
}
