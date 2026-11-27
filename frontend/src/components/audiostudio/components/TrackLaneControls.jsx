import { useEffect, useRef, useState } from "react";
import { Headphones, MoreHorizontal, VolumeX, X } from "lucide-react";
import { TrackControls } from "./TrackControls";
import { TrackSizeToggle } from "./TrackSizeToggle";

export function TrackLaneControls({ collapsed, condensed = false, onToggleCollapsed, ...controls }) {
  const { track, toggleMute, toggleSolo, isActive } = controls;
  const [showOptions, setShowOptions] = useState(false);
  const dialogRef = useRef(null);
  useEffect(() => {
    const dialog = dialogRef.current;
    if ((collapsed || condensed) && showOptions && isActive) dialog?.showModal();
    return () => dialog?.close();
  }, [collapsed, condensed, showOptions, isActive]);

  if (!collapsed && !condensed) return <TrackControls {...controls} onCollapse={onToggleCollapsed} />;
  return <div className="studio-mini-controls" style={{ "--track-color": track.color || "#3b82f6" }}>
    <div className="studio-mini-title"><TrackSizeToggle name={track.name} collapsed={collapsed} onToggle={onToggleCollapsed} /><span title={track.name}>{track.name}</span></div>
    <div className="studio-mini-actions">
      <button data-track-action="mute" aria-label={`Mute ${track.name}`} aria-pressed={!!track.muted} onClick={() => toggleMute(track.id)}><VolumeX size={12} /> Mute</button>
      <button data-track-action="solo" aria-label={`Solo ${track.name}`} aria-pressed={!!track.solo} onClick={() => toggleSolo(track.id)}><Headphones size={12} /> Solo</button>
      <button className="studio-track-menu-button" title="Track options" aria-label={`Options for ${track.name}`} aria-haspopup="dialog" onClick={() => setShowOptions(true)}><MoreHorizontal size={16} /></button>
    </div>
    <dialog ref={dialogRef} className="studio-track-options" aria-label={`Options for ${track.name}`} onKeyDown={event => event.stopPropagation()} onCancel={event => { event.preventDefault(); setShowOptions(false); }}>
      <header><strong title={track.name}>{track.name}</strong><button autoFocus aria-label="Close track options" onClick={() => setShowOptions(false)}><X size={18} /></button></header>
      <TrackControls {...controls} />
      {collapsed && <footer><button onClick={() => { setShowOptions(false); onToggleCollapsed(); }}>Expand waveform lane</button></footer>}
    </dialog>
  </div>;
}
