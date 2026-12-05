import { RotateCcw, X } from "lucide-react";

const SLIDERS = [
  ["videoWidth", "Video panel width", 200, 600],
  ["videoHeight", "Video preview height", 120, 520],
  ["mixerWidth", "Mixer panel width", 240, 420],
  ["trackHeight", "Track lane height", 144, 280],
  ["workspaceHeight", "Editor height", 560, 1200],
];

export function StudioLayoutControls({ layout, updateLayout, resetLayout, onClose, hasVideo, fitFiveTracks, setFitFiveTracks, compactTracks, setCompactTracks }) {
  return <section id="studio-layout-controls" className="studio-layout-controls" aria-label="Customize editor layout">
    <div className="studio-layout-title"><strong>Customize layout</strong><button onClick={onClose} aria-label="Close layout controls"><X size={16} /></button></div>
    <p>Drag panel borders or use the sliders. Sizes are saved on this browser.</p>
    <label className="studio-layout-check"><input type="checkbox" checked={fitFiveTracks} onChange={event => setFitFiveTracks(event.target.checked)} /> Fill editor height (lanes share the available space)</label>
    <label className="studio-layout-check"><input type="checkbox" checked={compactTracks} disabled={fitFiveTracks} onChange={event => setCompactTracks(event.target.checked)} /> Compact lanes (manual height only)</label>
    {SLIDERS.map(([key, label, min, max]) => <label key={key} className="studio-layout-slider"><span>{label}<output>{key === "trackHeight" && fitFiveTracks ? "Auto" : `${layout[key]} px`}</output></span><input aria-label={label} type="range" min={min} max={max} step={1} value={layout[key]} disabled={key.startsWith("video") ? !hasVideo || !layout.videoExpanded : (key === "trackHeight" && fitFiveTracks)} onChange={event => updateLayout(key, Number(event.target.value))} /></label>)}
    {hasVideo && <label className="studio-layout-check"><input type="checkbox" checked={layout.videoExpanded} onChange={event => updateLayout("videoExpanded", event.target.checked)} /> Show reference video</label>}
    {fitFiveTracks && <p>Lane height is automatic. Turn off "Fill editor height" to set it manually.</p>}
    <button className="studio-layout-reset" onClick={resetLayout}><RotateCcw size={13} /> Reset layout</button>
  </section>;
}
