import { useState } from "react";
import { Bookmark, Plus, X, Check } from "lucide-react";
import { useLanguage } from "../../i18n/LanguageContext";

const KEY = "separation-presets-v1";

const read = () => {
  try {
    const list = JSON.parse(localStorage.getItem(KEY));
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
};

// One-click saved combinations of model and output options.
export const SeparationPresets = ({ current, onApply, disabled }) => {
  const { t } = useLanguage();
  const [presets, setPresets] = useState(read);
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState("");

  const persist = (next) => {
    setPresets(next);
    try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* storage unavailable */ }
  };

  const save = () => {
    const label = name.trim();
    if (!label) return;
    const others = presets.filter((p) => p.name.toLowerCase() !== label.toLowerCase());
    persist([...others, { name: label, settings: current }]);
    setName("");
    setNaming(false);
  };

  const matches = (preset) => JSON.stringify(preset.settings) === JSON.stringify(current);

  return (
    <div className="mb-3 flex flex-wrap items-center gap-1.5" role="group" aria-label={t("sep.presetsAria")}>
      <span className="flex items-center gap-1 pr-1 text-[10px] font-black uppercase tracking-widest text-gray-500">
        <Bookmark className="h-3 w-3" /> {t("sep.presetsTitle")}
      </span>
      {presets.length === 0 && !naming && (
        <span className="text-[11px] text-gray-600">{t("sep.presetsHint")}</span>
      )}
      {presets.map((preset) => {
        const active = matches(preset);
        return (
          <span
            key={preset.name}
            className={`group flex h-7 items-center overflow-hidden rounded-full border text-xs font-bold ${
              active ? "border-primary-400/60 bg-primary-500/20 text-primary-100" : "border-white/10 bg-dark-800 text-gray-300"
            }`}
          >
            <button
              type="button"
              disabled={disabled}
              onClick={() => onApply(preset.settings)}
              className="flex h-full items-center gap-1 px-2.5 hover:bg-white/10 disabled:opacity-50 cursor-pointer"
              title={t("sep.applyPresetTitle")}
            >
              {active && <Check className="h-3 w-3" />}
              {preset.name}
            </button>
            <button
              type="button"
              onClick={() => persist(presets.filter((p) => p.name !== preset.name))}
              className="grid h-full w-6 place-items-center text-gray-500 hover:bg-red-600/25 hover:text-red-300 cursor-pointer"
              title={t("sep.deletePresetTitle", { name: preset.name })}
              aria-label={t("sep.deletePresetAria", { name: preset.name })}
            >
              <X className="h-3 w-3" />
            </button>
          </span>
        );
      })}
      {naming ? (
        <span className="flex items-center gap-1">
          <input
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") save();
              if (e.key === "Escape") setNaming(false);
            }}
            maxLength={28}
            placeholder={t("sep.presetNamePlaceholder")}
            className="h-7 w-36 rounded-full border border-primary-500/40 bg-dark-900 px-3 text-xs text-white outline-none"
          />
          <button type="button" onClick={save} disabled={!name.trim()} className="h-7 rounded-full bg-primary-600 px-3 text-xs font-bold text-white disabled:opacity-40 cursor-pointer">
            {t("sep.save")}
          </button>
        </span>
      ) : (
        <button
          type="button"
          onClick={() => setNaming(true)}
          className="flex h-7 items-center gap-1 rounded-full border border-dashed border-white/20 px-2.5 text-xs font-bold text-gray-400 hover:border-primary-400/50 hover:text-primary-200 cursor-pointer"
          title={t("sep.saveCurrentTitle")}
        >
          <Plus className="h-3 w-3" /> {t("sep.saveCurrent")}
        </button>
      )}
    </div>
  );
};
