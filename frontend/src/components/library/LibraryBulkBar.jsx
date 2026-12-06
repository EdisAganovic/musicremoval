import React, { useState } from "react";
import { AudioLines, Loader2, Trash2, X, Sliders, FolderInput, Pencil, Tag } from "lucide-react";
import { cleanTag } from "./libraryTags.js";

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
  onRename,
  onAddTag,
  onRemoveTag,
  selectedTags = [],
  knownTags = [],
}) => {
  const [tagging, setTagging] = useState(false);
  const [tagText, setTagText] = useState("");
  if (count === 0) return null;
  const submitTag = () => {
    const tag = cleanTag(tagText);
    if (tag) onAddTag(tag);
    setTagText("");
  };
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

      <button
        type="button"
        onClick={onRename}
        className={`${btn} border-white/10 bg-dark-800 text-gray-200 hover:bg-dark-700`}
        title="Rename the selected files with a pattern"
      >
        <Pencil className="h-4 w-4" />
        Rename
      </button>

      <button
        type="button"
        onClick={() => setTagging((v) => !v)}
        aria-expanded={tagging}
        className={`${btn} ${tagging ? "border-amber-400/50 bg-amber-500/15 text-amber-200" : "border-white/10 bg-dark-800 text-gray-200 hover:bg-dark-700"}`}
        title="Add or remove tags on the selected files"
      >
        <Tag className="h-4 w-4" />
        Tags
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
      {tagging && (
        <div className="flex w-full flex-wrap items-center gap-1.5 border-t border-white/10 pt-2">
          <input
            autoFocus
            value={tagText}
            onChange={(e) => setTagText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") submitTag();
              if (e.key === "Escape") setTagging(false);
              e.stopPropagation();
            }}
            list="library-known-tags"
            maxLength={24}
            placeholder="Type a tag, press Enter"
            className="h-8 w-44 rounded-lg border border-amber-400/40 bg-dark-900 px-3 text-xs text-white outline-none"
          />
          <datalist id="library-known-tags">
            {knownTags.map((t) => <option key={t} value={t} />)}
          </datalist>
          <button type="button" onClick={submitTag} disabled={!cleanTag(tagText)} className="h-8 rounded-lg bg-amber-600 px-3 text-xs font-bold text-white disabled:opacity-40 cursor-pointer">
            Add to {count}
          </button>
          {selectedTags.map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => onRemoveTag(t)}
              className="flex h-8 items-center gap-1 rounded-full border border-amber-400/30 bg-amber-500/10 px-2.5 text-xs font-bold text-amber-200 hover:bg-red-600/25 hover:text-red-200 cursor-pointer"
              title={`Remove #${t} from the selected files`}
            >
              #{t} <X className="h-3 w-3" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
};
