import { useEffect, useRef, useState } from "react";
import { Headphones, MoreHorizontal, VolumeX } from "lucide-react";
import { TrackControls } from "./TrackControls";
import { TrackOptionsPanel } from "./TrackOptionsPanel";
import { TrackSizeToggle } from "./TrackSizeToggle";

export function TrackLaneControls({ collapsed, condensed = false, onToggleCollapsed, ...controls }) {
  const { track, toggleMute, toggleSolo, isActive, editingTrackId, setEditingTrackId, editingName, setEditingName, handleRenameTrack } = controls;
  const isRenaming = editingTrackId === track.id;
  const [showOptions, setShowOptions] = useState(false);
  const dialogRef = useRef(null);
  useEffect(() => {
    const dialog = dialogRef.current;
    if ((collapsed || condensed) && showOptions && isActive) dialog?.showModal();
    return () => dialog?.close();
  }, [collapsed, condensed, showOptions, isActive]);

  if (!collapsed && !condensed) return <TrackControls {...controls} onCollapse={onToggleCollapsed} />;
  return <div className="studio-mini-controls" style={{ "--track-color": track.color || "#3b82f6" }}>
    <div className="studio-mini-title"><TrackSizeToggle name={track.name} collapsed={collapsed} onToggle={onToggleCollapsed} />{isRenaming ? (
        <input
          autoFocus
          aria-label={`Rename ${track.name}`}
          value={editingName}
          onChange={event => setEditingName(event.target.value)}
          onKeyDown={event => {
            event.stopPropagation();
            if (event.key === "Enter") handleRenameTrack(track.id);
            if (event.key === "Escape") setEditingTrackId(null);
          }}
          onBlur={() => handleRenameTrack(track.id)}
          onFocus={event => event.target.select()}
          className="min-w-0 flex-1 bg-[#11192e] border border-blue-500 rounded px-1 text-xs text-white focus:outline-none"
        />
      ) : (
        <span
          title="Double click to rename"
          className="cursor-text"
          onDoubleClick={() => { setEditingTrackId(track.id); setEditingName(track.name); }}
        >{track.name}</span>
      )}</div>
    <div className="studio-mini-actions">
      <button data-track-action="mute" aria-label={`Mute ${track.name}`} aria-pressed={!!track.muted} onClick={() => toggleMute(track.id)}><VolumeX size={12} /> Mute</button>
      <button data-track-action="solo" aria-label={`Solo ${track.name}`} aria-pressed={!!track.solo} onClick={() => toggleSolo(track.id)}><Headphones size={12} /> Solo</button>
      <button className="studio-track-menu-button" title="Track options" aria-label={`Options for ${track.name}`} aria-haspopup="dialog" onClick={() => setShowOptions(true)}><MoreHorizontal size={16} /></button>
    </div>
    <dialog ref={dialogRef} className="studio-track-options" aria-label={`Options for ${track.name}`} onKeyDown={event => event.stopPropagation()} onCancel={event => { event.preventDefault(); setShowOptions(false); }}>
      <TrackOptionsPanel {...controls} onClose={() => setShowOptions(false)} />
      {collapsed && <footer><button onClick={() => { setShowOptions(false); onToggleCollapsed(); }}>Expand waveform lane</button></footer>}
    </dialog>
  </div>;
}
