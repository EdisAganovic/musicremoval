import { useMemo, useState } from "react";
import { X, Pencil, ArrowRight, Loader2 } from "lucide-react";
import { applyRenamePattern } from "./libraryTags.js";
import { useLanguage } from "../../i18n/LanguageContext";

const stem = (path) => {
  const file = String(path || "").split(/[\\/]/).pop() || "";
  const dot = file.lastIndexOf(".");
  return dot > 0 ? file.slice(0, dot) : file;
};

const fieldClass =
  "h-9 w-full rounded-lg border border-white/10 bg-dark-800 px-3 text-sm text-white outline-none focus:border-primary-500/60";

// Rename several files at once with a pattern, with a live preview of every new name.
export const LibraryBulkRenameModal = ({ items, onClose, onApply }) => {
  const { t } = useLanguage();
  const [pattern, setPattern] = useState("{name}");
  const [find, setFind] = useState("");
  const [replace, setReplace] = useState("");
  const [start, setStart] = useState(1);
  const [pad, setPad] = useState(2);
  const [busy, setBusy] = useState(false);

  const rows = useMemo(() => {
    const names = items.map((item) => stem(item.result_files?.[0]));
    const next = names.map((name, i) => applyRenamePattern(name, i, { pattern, find, replace, start, pad }));
    return items.map((item, i) => ({
      item,
      from: names[i],
      to: next[i],
      changed: next[i] && next[i] !== names[i],
      clash: next[i] && next.indexOf(next[i]) !== i,
    }));
  }, [items, pattern, find, replace, start, pad]);

  const changes = rows.filter((r) => r.changed);
  const hasClash = rows.some((r) => r.clash);

  const apply = async () => {
    setBusy(true);
    await onApply(changes.map((r) => ({ item: r.item, newName: r.to })));
    setBusy(false);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm" onClick={onClose}>
      <div
        className="flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-white/10 bg-dark-900 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label={t("lib.bulkRename.aria")}
      >
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-3">
          <h3 className="flex items-center gap-2 text-base font-bold text-white">
            <Pencil className="h-4 w-4 text-primary-300" /> {t("lib.bulkRename.title", { count: items.length })}
          </h3>
          <button type="button" onClick={onClose} className="grid h-8 w-8 place-items-center rounded-lg text-gray-400 hover:bg-white/10 cursor-pointer" aria-label={t("lib.bulkRename.close")}>
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="grid gap-3 border-b border-white/10 px-5 py-4 sm:grid-cols-2">
          <label className="sm:col-span-2">
            <span className="mb-1 block text-[10px] font-black uppercase tracking-widest text-gray-500">{t("lib.bulkRename.patternLabel")}</span>
            <input className={fieldClass} value={pattern} onChange={(e) => setPattern(e.target.value)} spellCheck={false} />
            <span className="mt-1 block text-[11px] text-gray-500">
              <code className="text-primary-300">{"{name}"}</code> {t("lib.bulkRename.patternHelp1")} · <code className="text-primary-300">{"{n}"}</code> {t("lib.bulkRename.patternHelp2")} · <code className="text-primary-300">{"{date}"}</code> {t("lib.bulkRename.patternHelp3")}
            </span>
          </label>
          <label>
            <span className="mb-1 block text-[10px] font-black uppercase tracking-widest text-gray-500">{t("lib.bulkRename.findLabel")}</span>
            <input className={fieldClass} value={find} onChange={(e) => setFind(e.target.value)} placeholder={t("lib.bulkRename.findPlaceholder")} />
          </label>
          <label>
            <span className="mb-1 block text-[10px] font-black uppercase tracking-widest text-gray-500">{t("lib.bulkRename.replaceLabel")}</span>
            <input className={fieldClass} value={replace} onChange={(e) => setReplace(e.target.value)} placeholder={t("lib.bulkRename.replacePlaceholder")} />
          </label>
          <label>
            <span className="mb-1 block text-[10px] font-black uppercase tracking-widest text-gray-500">{t("lib.bulkRename.startAt")}</span>
            <input type="number" min="0" className={fieldClass} value={start} onChange={(e) => setStart(e.target.value)} />
          </label>
          <label>
            <span className="mb-1 block text-[10px] font-black uppercase tracking-widest text-gray-500">{t("lib.bulkRename.digits")}</span>
            <input type="number" min="1" max="6" className={fieldClass} value={pad} onChange={(e) => setPad(e.target.value)} />
          </label>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-3">
          <ul className="space-y-1">
            {rows.map((r) => (
              <li key={r.item.task_id} className="flex items-center gap-2 text-xs">
                <span className="min-w-0 flex-1 truncate text-gray-400" title={r.from}>{r.from}</span>
                <ArrowRight className="h-3.5 w-3.5 shrink-0 text-gray-600" />
                <span
                  className={`min-w-0 flex-1 truncate font-semibold ${r.clash ? "text-red-300" : r.changed ? "text-emerald-300" : "text-gray-600"}`}
                  title={r.to}
                >
                  {r.to || t("lib.bulkRename.emptyPreview")}
                </span>
              </li>
            ))}
          </ul>
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-white/10 px-5 py-3">
          <span className="text-xs text-gray-500">
            {hasClash ? t("lib.bulkRename.clashWarning") : t("lib.bulkRename.willChange", { changes: changes.length, total: items.length })}
          </span>
          <div className="flex gap-2">
            <button type="button" onClick={onClose} className="h-9 rounded-lg px-4 text-sm font-bold text-gray-300 hover:bg-white/10 cursor-pointer">
              {t("lib.bulkRename.cancel")}
            </button>
            <button
              type="button"
              onClick={apply}
              disabled={busy || hasClash || changes.length === 0}
              className="flex h-9 items-center gap-2 rounded-lg bg-primary-600 px-4 text-sm font-bold text-white hover:bg-primary-500 disabled:opacity-40 cursor-pointer"
            >
              {busy && <Loader2 className="h-4 w-4 animate-spin" />}
              {t("lib.bulkRename.applyBtn", { count: changes.length })}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
