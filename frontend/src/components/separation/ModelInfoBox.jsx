import React from "react";
import { Info } from "lucide-react";
import { MODEL_INFO } from "./separationConstants";

const HARDWARE_STYLE = {
  CPU: "border-sky-400/30 bg-sky-400/10 text-sky-300",
  GPU: "border-emerald-400/30 bg-emerald-400/10 text-emerald-300",
  "CPU + GPU": "border-amber-400/30 bg-amber-400/10 text-amber-300",
};

export const ModelInfoBox = ({ model }) => {
  const info = MODEL_INFO[model];
  if (!info) return null;

  return (
    <div
      className="mt-3 rounded-xl border border-white/5 bg-dark-800/50 p-3"
      role="note"
      aria-label={`About ${info.title}`}
    >
      <div className="flex items-center justify-between gap-2">
        <p className="flex items-center gap-1.5 text-xs font-bold text-white">
          <Info className="h-3.5 w-3.5 text-primary-300" aria-hidden="true" />
          {info.title}
        </p>
        <span
          className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-bold ${
            HARDWARE_STYLE[info.hardware] || HARDWARE_STYLE.CPU
          }`}
          title="Hardware this model runs on"
        >
          Runs on {info.hardware}
        </span>
      </div>
      <p className="mt-1.5 text-[11px] leading-relaxed text-gray-300">{info.summary}</p>
      {info.note && <p className="mt-1 text-[11px] leading-relaxed text-amber-200/80">{info.note}</p>}
    </div>
  );
};
