import React from "react";
import { TYPE_FILTERS, formatBytes } from "./libraryUtils.js";
import { useLanguage } from "../../i18n/LanguageContext";

// Quick filters with live counts, e.g. "Not processed 42".
export const LibraryFilterChips = ({ typeFilter, setTypeFilter, counts, reclaimableBytes, tagList = [], tagFilter, setTagFilter }) => {
  const { t } = useLanguage();
  return (
  <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={t("lib.filter.ariaGroup")}>
    {TYPE_FILTERS.map((f) => {
      const active = typeFilter === f.id;
      const count = counts[f.id];
      if ((f.id === "duplicates" || f.id === "recent" || f.id === "missing") && !count && !active) return null;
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
              ? t("lib.filter.dupTitle", { size: formatBytes(reclaimableBytes) })
              : undefined
          }
        >
          {t(`lib.filter.${f.id}`)}
          <span className={`font-mono text-[10px] ${active ? "text-primary-300" : "text-gray-500"}`}>
            {count ?? 0}
          </span>
          {f.id === "duplicates" && reclaimableBytes > 0 && (
            <span className="text-[10px] text-amber-300">· {formatBytes(reclaimableBytes)}</span>
          )}
        </button>
      );
    })}
    {tagList.length > 0 && <span className="mx-1 h-5 w-px bg-white/10" aria-hidden="true" />}
    {tagList.map(({ tag, count }) => {
      const active = tagFilter === tag;
      return (
        <button
          key={tag}
          type="button"
          onClick={() => setTagFilter(active ? null : tag)}
          aria-pressed={active}
          className={`flex h-8 items-center gap-1 rounded-full border px-2.5 text-xs font-bold transition cursor-pointer ${
            active
              ? "border-amber-400/60 bg-amber-500/20 text-amber-200"
              : "border-white/10 bg-dark-800/80 text-gray-400 hover:bg-dark-700 hover:text-white"
          }`}
          title={active ? t("lib.filter.tagClearTitle") : t("lib.filter.tagOnlyTitle", { tag })}
        >
          #{tag}
          <span className="font-mono text-[10px] text-gray-500">{count}</span>
        </button>
      );
    })}
  </div>
  );
};
