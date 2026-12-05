import React from "react";
import { AudioLines, Loader2, Trash2, X, Sliders, FolderInput } from "lucide-react";

// Floating bar that appears while rows are selected.
export const LibraryBulkBar = ({
  count,
  moveTargets,
  onMove,
  onSeparate,
  isSeparating,
  onOpenInStudio,
  onDelete,
  onClear,
}) => {
  if (count === 0) return null;
  const btn =
    "h-9 px-3 rounded-lg text-xs font-bold flex items-center gap-1.5 border transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed";
  return (
    <div
      className="sticky bottom-3 z-20 mx-auto mt-3 flex w-fit max-w-full flex-wrap items-center gap-2 rounded-2xl border border-primary-500/30 bg-dark-900/95 px-3 py-2 shadow-2xl shadow-black/50 backdrop-blur-xl"
      role="toolbar"
      aria-label="Actions for selected files"
    >
      <span className="px-1 text-sm font-bold text-white">
        {count} selected
      </span>
      <span className="h-5 w-px bg-white/10" aria-hidden="true" />

      <button
        type="button"
        onClick={onSeparate}
        disabled={isSeparating}
        className={`${btn} border-emerald-500/30 bg-emerald-600/10 text-emerald-300 hover:bg-emerald-600/25`}
        title="Separate all selected files"
      >
        {isSeparating ? <Loader2 className="h-4 w-4 animate-spin" /> : <AudioLines className="h-4 w-4" />}
        Separate
      </button>

      <button
        type="button"
        onClick={onOpenInStudio}
        disabled={count !== 1}
        className={`${btn} border-primary-400/30 bg-primary-400/10 text-primary-300 hover:bg-primary-400/20`}
        title={count === 1 ? "Open in Audio Studio" : "Select a single file to open it in Audio Studio"}
      >
        <Sliders className="h-4 w-4" />
        Open in Studio
      </button>

      <label className="relative" title="Move selected files to a folder">
        <FolderInput className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
        <select
          value=""
          onChange={(e) => {
            if (e.target.value) onMove(e.target.value);
          }}
          className="h-9 cursor-pointer rounded-lg border border-white/10 bg-dark-800 pl-8 pr-2 text-xs font-bold text-gray-200 outline-none hover:bg-dark-700"
          aria-label="Move selected files to"
        >
          <option value="">Move to…</option>
          {moveTargets.map((t) => (
            <option key={t.value} value={t.value}>
              {t.label}
            </option>
          ))}
        </select>
      </label>

      <button
        type="button"
        onClick={onDelete}
        className={`${btn} border-red-500/30 bg-red-600/15 text-red-300 hover:bg-red-600/30`}
        title="Delete selected files (Del)"
      >
        <Trash2 className="h-4 w-4" />
        Delete
      </button>

      <button
        type="button"
        onClick={onClear}
        className="grid h-9 w-9 place-items-center rounded-lg text-gray-400 hover:bg-white/10 hover:text-white cursor-pointer"
        title="Clear selection (Esc)"
        aria-label="Clear selection"
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  );
};
