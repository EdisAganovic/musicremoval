import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Gauge, Loader2 } from "lucide-react";
import { useLanguage } from "../../../i18n/LanguageContext";

const TARGET = -14;

export function LoudnessMenu({ tracks, onMeasure, onNormalize }) {
  const { t } = useLanguage();
  const verdict = (lufs) => {
    if (lufs === null || lufs === undefined) return { text: t("st.loud.silent"), color: "text-gray-500" };
    const diff = lufs - TARGET;
    if (Math.abs(diff) <= 1) return { text: t("st.loud.onTarget"), color: "text-emerald-400" };
    return diff > 0
      ? { text: t("st.loud.tooLoud", { db: diff.toFixed(1) }), color: "text-amber-300" }
      : { text: t("st.loud.tooQuiet", { db: Math.abs(diff).toFixed(1) }), color: "text-sky-300" };
  };
  const [pos, setPos] = useState(null);
  const [rows, setRows] = useState(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");
  const buttonRef = useRef(null);
  const popRef = useRef(null);
  const open = !!pos;

  const measure = async () => {
    setBusy(true);
    setProgress(t("st.loud.measuring"));
    try {
      setRows(await onMeasure());
    } catch {
      setRows([]);
    }
    setProgress("");
    setBusy(false);
  };

  useEffect(() => {
    if (!open) return undefined;
    const onPointer = (e) => {
      if (popRef.current?.contains(e.target) || buttonRef.current?.contains(e.target)) return;
      setPos(null);
    };
    const onKey = (e) => e.key === "Escape" && setPos(null);
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const toggle = () => {
    if (open) return setPos(null);
    const r = buttonRef.current.getBoundingClientRect();
    setPos({ left: Math.max(8, Math.min(window.innerWidth - 388, r.right - 380)), bottom: window.innerHeight - r.top + 8 });
    measure();
  };

  const normalizeAll = async () => {
    const targets = (rows || []).filter((r) => r.lufs !== null && Math.abs(r.lufs - TARGET) > 1);
    setBusy(true);
    for (let i = 0; i < targets.length; i += 1) {
      setProgress(t("st.loud.normalizing", { i: i + 1, total: targets.length }));
      await onNormalize(targets[i].track_id, "lufs");
    }
    setBusy(false);
    await measure();
  };

  const offTarget = (rows || []).filter((r) => r.lufs !== null && Math.abs(r.lufs - TARGET) > 1).length;

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        onClick={toggle}
        disabled={!tracks.length}
        aria-expanded={open}
        title={t("st.loud.btnTitle")}
        className="studio-transport-control flex items-center gap-1.5 rounded-xl border border-gray-700/60 bg-[#172038] px-2.5 py-1.5 text-xs font-semibold text-gray-300 hover:text-white disabled:opacity-40"
      >
        <Gauge className="h-3.5 w-3.5" />
        <span>{t("st.loud.btnLabel")}</span>
      </button>
      {open &&
        createPortal(
          <div
            ref={popRef}
            role="dialog"
            aria-label={t("st.loud.dialogAria")}
            style={{ position: "fixed", left: pos.left, bottom: pos.bottom, width: 380, zIndex: 1000 }}
            className="rounded-lg border border-gray-600 bg-[#0b1220] p-3 shadow-2xl"
          >
            <div className="mb-2 flex items-center justify-between">
              <span className="text-[10px] font-bold uppercase tracking-wider text-gray-500">{t("st.loud.header", { target: TARGET })}</span>
              {busy && <Loader2 className="h-3.5 w-3.5 animate-spin text-gray-400" />}
            </div>
            {rows === null || (busy && !rows.length) ? (
              <p className="py-3 text-xs text-gray-400">{progress || t("st.loud.measuring")}</p>
            ) : rows.length === 0 ? (
              <p className="py-3 text-xs text-gray-400">{t("st.loud.measureFailed")}</p>
            ) : (
              <ul className="space-y-1.5">
                {rows.map((r) => {
                  const v = verdict(r.lufs);
                  return (
                    <li key={r.track_id} className="flex items-center justify-between gap-3 text-xs">
                      <span className="min-w-0 flex-1 truncate text-gray-200" title={r.name}>{r.name}</span>
                      <span className="shrink-0 font-mono text-gray-300">{r.lufs === null ? "—" : `${r.lufs.toFixed(1)} LUFS`}</span>
                      <span className={`w-24 shrink-0 text-right text-[11px] ${v.color}`}>{v.text}</span>
                    </li>
                  );
                })}
              </ul>
            )}
            <div className="mt-3 flex items-center justify-between gap-2 border-t border-gray-700/60 pt-2">
              <span className="text-[11px] text-gray-500">{progress || (offTarget ? t("st.loud.offTarget", { count: offTarget, plural: offTarget > 1 ? "s" : "" }) : rows ? t("st.loud.allOnTarget") : "")}</span>
              <button
                type="button"
                onClick={normalizeAll}
                disabled={busy || offTarget === 0}
                className="h-8 rounded-lg bg-blue-600 px-3 text-xs font-bold text-white hover:bg-blue-500 disabled:opacity-40"
                title="Rewrites each off-target track's audio to the goal loudness. This cannot be undone with Undo."
              >
                Level all to {TARGET} LUFS
              </button>
            </div>
          </div>,
          document.body
        )}
    </>
  );
}
