import React from "react";
import { TYPE_FILTERS, formatBytes } from "./libraryUtils.js";

// Quick filters with live counts, e.g. "Not processed 42".
export const LibraryFilterChips = ({ typeFilter, setTypeFilter, counts, reclaimableBytes }) => (
  <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter files">
    {TYPE_FILTERS.map((f) => {
      const active = typeFilter === f.id;
      const count = counts[f.id];
      if (f.id === "duplicates" && !count && !active) return null;
      return (
        <button
          key={f.id}
          type="button"
          onClick={() => setTypeFilter(f.id)}
          aria-pressed={active}
          className={`flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-bold transition cursor-pointer ${
            active
              ? "border-primary-400/60 bg-primary-500/20 text-primary-200"
              : "border-white/10 bg-dark-800/80 text-gray-400 hover:bg-dark-700 hover:text-white"
          }`}
          title={
            f.id === "duplicates" && reclaimableBytes
              ? `Identical files you could delete to free ${formatBytes(reclaimableBytes)}`
              : undefined
          }
        >
          {f.label}
          <span className={`font-mono text-[10px] ${active ? "text-primary-300" : "text-gray-500"}`}>
            {count ?? 0}
          </span>
          {f.id === "duplicates" && reclaimableBytes > 0 && (
            <span className="text-[10px] text-amber-300">· {formatBytes(reclaimableBytes)}</span>
          )}
        </button>
      );
    })}
  </div>
);
