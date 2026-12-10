import { ChevronDown, ChevronUp } from "lucide-react";
import { useLanguage } from "../../../i18n/LanguageContext";

export function TrackSizeToggle({ name, collapsed, onToggle }) {
  const { t } = useLanguage();
  const Icon = collapsed ? ChevronDown : ChevronUp;
  return <button className="studio-track-size-toggle" aria-label={`${collapsed ? t("st.track.expand") : t("st.track.minimize")} ${name}`} aria-expanded={!collapsed} title={collapsed ? t("st.track.expandControlsTitle") : t("st.track.minimizeWaveformTitle")} onClick={onToggle}><Icon size={14} /></button>;
}
