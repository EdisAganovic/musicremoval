import { RotateCcw, X } from "lucide-react";
import { useLanguage } from "../../../i18n/LanguageContext";

const SLIDERS = [
  ["videoWidth", "st.layout.videoWidth", 200, 600],
  ["videoHeight", "st.layout.videoHeight", 120, 520],
  ["mixerWidth", "st.layout.mixerWidth", 240, 420],
  ["trackHeight", "st.layout.trackHeight", 144, 280],
  ["workspaceHeight", "st.layout.workspaceHeight", 560, 1200],
];

export function StudioLayoutControls({ layout, updateLayout, resetLayout, onClose, hasVideo, fitFiveTracks, setFitFiveTracks, compactTracks, setCompactTracks }) {
  const { t } = useLanguage();
  return <section id="studio-layout-controls" className="studio-layout-controls" aria-label={t("st.layout.aria")}>
    <div className="studio-layout-title"><strong>{t("st.layout.title")}</strong><button onClick={onClose} aria-label={t("st.layout.closeAria")}><X size={16} /></button></div>
    <p>{t("st.layout.desc")}</p>
    <label className="studio-layout-check"><input type="checkbox" checked={fitFiveTracks} onChange={event => setFitFiveTracks(event.target.checked)} /> {t("st.layout.fillHeight")}</label>
    <label className="studio-layout-check"><input type="checkbox" checked={compactTracks} disabled={fitFiveTracks} onChange={event => setCompactTracks(event.target.checked)} /> {t("st.layout.compactLanes")}</label>
    {SLIDERS.map(([key, labelKey, min, max]) => {
      const label = t(labelKey);
      return <label key={key} className="studio-layout-slider"><span>{label}<output>{key === "trackHeight" && fitFiveTracks ? t("st.layout.auto") : `${layout[key]} px`}</output></span><input aria-label={label} type="range" min={min} max={max} step={1} value={layout[key]} disabled={key.startsWith("video") ? !hasVideo || !layout.videoExpanded : (key === "trackHeight" && fitFiveTracks)} onChange={event => updateLayout(key, Number(event.target.value))} /></label>;
    })}
    {hasVideo && <label className="studio-layout-check"><input type="checkbox" checked={layout.videoExpanded} onChange={event => updateLayout("videoExpanded", event.target.checked)} /> {t("st.layout.showVideo")}</label>}
    {fitFiveTracks && <p>{t("st.layout.autoHint")}</p>}
    <button className="studio-layout-reset" onClick={resetLayout}><RotateCcw size={13} /> {t("st.layout.reset")}</button>
  </section>;
}
