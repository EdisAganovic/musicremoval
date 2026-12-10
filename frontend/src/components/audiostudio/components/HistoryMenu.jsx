import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { History } from "lucide-react";
import { useLanguage } from "../../../i18n/LanguageContext";

const timeLabel = (at) => new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });

// Clock button that lists every edit of the session; click one to go back (or forward) to it.
export function HistoryMenu({ history, historyIdx, onJump }) {
  const { t } = useLanguage();
  const [pos, setPos] = useState(null);
  const buttonRef = useRef(null);
  const popRef = useRef(null);
  const open = !!pos;

  useEffect(() => {
    if (!open) return undefined;
    const close = () => setPos(null);
    const onPointer = (e) => {
      if (popRef.current?.contains(e.target) || buttonRef.current?.contains(e.target)) return;
      close();
    };
    const onKey = (e) => e.key === "Escape" && close();
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", close);
    };
  }, [open]);

  useEffect(() => {
    if (open) popRef.current?.querySelector('[aria-current="step"]')?.scrollIntoView({ block: "nearest" });
  }, [open, historyIdx]);

  const toggle = () => {
    if (open) return setPos(null);
    const r = buttonRef.current.getBoundingClientRect();
    setPos({ left: Math.max(8, Math.min(window.innerWidth - 308, r.left)), top: r.bottom + 8 });
  };

  const entries = history.map((entry, index) => ({ ...entry, index })).reverse();

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        onClick={toggle}
        disabled={history.length < 2}
        aria-expanded={open}
        aria-label={t("st.hist.aria")}
        title={t("st.hist.title")}
        className="p-1 text-gray-400 hover:text-white disabled:opacity-30 rounded hover:bg-white/5 transition"
      >
        <History className="w-3.5 h-3.5" />
      </button>
      {open &&
        createPortal(
          <div
            ref={popRef}
            role="listbox"
            aria-label={t("st.hist.aria")}
            style={{ position: "fixed", left: pos.left, top: pos.top, width: 300, zIndex: 1000 }}
            className="max-h-80 overflow-y-auto rounded-lg border border-gray-600 bg-[#0b1220] py-1 shadow-2xl"
          >
            <div className="px-3 py-1.5 text-[10px] font-bold uppercase tracking-wider text-gray-500">
              {t("st.hist.header")}
            </div>
            {entries.map((entry) => {
              const current = entry.index === historyIdx;
              const undone = entry.index > historyIdx;
              return (
                <button
                  key={entry.index}
                  type="button"
                  role="option"
                  aria-selected={current}
                  aria-current={current ? "step" : undefined}
                  onClick={() => {
                    onJump(entry.index);
                    setPos(null);
                  }}
                  className={`flex w-full items-center justify-between gap-3 px-3 py-1.5 text-left text-xs transition ${
                    current ? "bg-amber-500/15 text-amber-200" : undone ? "text-gray-600 hover:bg-white/5" : "text-gray-200 hover:bg-white/5"
                  }`}
                >
                  <span className={`truncate ${undone ? "line-through" : ""}`}>{entry.label}</span>
                  <span className="shrink-0 font-mono text-[10px] text-gray-500">{timeLabel(entry.at)}</span>
                </button>
              );
            })}
          </div>,
          document.body
        )}
    </>
  );
}
