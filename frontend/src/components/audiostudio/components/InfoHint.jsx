import { useEffect, useRef, useState } from "react";
import { Info } from "lucide-react";
import { HELP } from "../utils/helpText";
import { useLanguage } from "../../../i18n/LanguageContext";

const WIDTH = 288;

// Small "i" button that opens a plain-language explanation. Uses fixed positioning
// so it is never clipped by scrolling containers or the track options dialog.
export function InfoHint({ topic, className = "" }) {
  const { t } = useLanguage();
  const help = HELP[topic];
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
    const onKey = (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        close();
      }
    };
    document.addEventListener("pointerdown", onPointer, true);
    document.addEventListener("keydown", onKey, true);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", close, true);
    return () => {
      document.removeEventListener("pointerdown", onPointer, true);
      document.removeEventListener("keydown", onKey, true);
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", close, true);
    };
  }, [open]);

  if (!help) return null;

  const toggle = (e) => {
    e.preventDefault(); // inside a <label> this must not flip the checkbox
    e.stopPropagation();
    if (open) {
      setPos(null);
      return;
    }
    const r = buttonRef.current.getBoundingClientRect();
    const left = Math.max(8, Math.min(window.innerWidth - WIDTH - 8, r.left + r.width / 2 - WIDTH / 2));
    const below = r.bottom + 8;
    const placeAbove = below + 220 > window.innerHeight && r.top > 240;
    setPos({ left, top: placeAbove ? undefined : below, bottom: placeAbove ? window.innerHeight - r.top + 8 : undefined });
  };

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        onClick={toggle}
        aria-label={t(`st.help.${topic}.title`)}
        aria-expanded={open}
        title={t(`st.help.${topic}.title`)}
        className={`inline-grid place-items-center w-5 h-5 shrink-0 rounded-full border border-gray-600 text-gray-400 hover:text-white hover:border-gray-400 hover:bg-white/10 ${open ? "bg-white/10 text-white" : ""} ${className}`}
      >
        <Info className="w-3 h-3" />
      </button>
      {open && (
        <div
          ref={popRef}
          role="dialog"
          aria-label={t(`st.help.${topic}.title`)}
          style={{ position: "fixed", left: pos.left, top: pos.top, bottom: pos.bottom, width: WIDTH, zIndex: 2147483647 }}
          className="rounded-lg border border-gray-600 bg-[#0b1220] p-3 text-left shadow-2xl"
        >
          <div className="mb-1.5 text-xs font-bold text-white">{t(`st.help.${topic}.title`)}</div>
          <div className="space-y-1.5 text-[11px] leading-relaxed font-normal normal-case tracking-normal text-gray-300">
            {help.body.map((_, i) => (
              <p key={i}>{t(`st.help.${topic}.b${i + 1}`)}</p>
            ))}
          </div>
        </div>
      )}
    </>
  );
}
