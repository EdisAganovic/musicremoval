import { ChevronDown, ChevronUp } from "lucide-react";

export function TrackSizeToggle({ name, collapsed, onToggle }) {
  const Icon = collapsed ? ChevronDown : ChevronUp;
  return <button className="studio-track-size-toggle" aria-label={`${collapsed ? "Expand" : "Minimize"} ${name}`} aria-expanded={!collapsed} title={collapsed ? "Expand track controls" : "Minimize to waveform"} onClick={onToggle}><Icon size={14} /></button>;
}
