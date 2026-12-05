import { useEffect, useRef, useState } from "react";
import { Headphones, MoreHorizontal, Trash2, VolumeX } from "lucide-react";
import { TrackControls } from "./TrackControls";
import { TrackOptionsPanel } from "./TrackOptionsPanel";
import { getTrackModelInfo } from "../utils/trackModels";

export function TrackLaneControls({ collapsed, condensed = false, onToggleCollapsed, ...controls }) {
  const { track, toggleMute, toggleSolo, isActive, editingTrackId, setEditingTrackId, editingName, setEditingName, handleRenameTrack } = controls;
  const isRenaming = editingTrackId === track.id;
  const [showOptions, setShowOptions] = useState(false);
  const dialogRef = useRef(null);
  // Two-step delete: first click arms the button, a second click within 3s deletes
  const [armedDelete, setArmedDelete] = useState(false);
  useEffect(() => {
    if (!armedDelete) return;
    const timer = setTimeout(() => setArmedDelete(false), 3000);
    return () => clearTimeout(timer);
  }, [armedDelete]);
  useEffect(() => {
    const dialog = dialogRef.current;
    if ((collapsed || condensed) && showOptions && isActive) dialog?.showModal();
    return () => dialog?.close();
  }, [collapsed, condensed, showOptions, isActive]);

  // Double-click empty space in the header to minimize / restore the lane
  // (controls, sliders, the name and the options dialog keep their own behaviour)
  const toggleOnEmptySpace = (event) => {
    if (event.target.closest('button, input, select, textarea, a, dialog, [title="Double click to rename"]')) return;
    onToggleCollapsed?.();
  };
  if (!collapsed && !condensed) {
    return <div style={{ display: "contents" }} onDoubleClick={toggleOnEmptySpace}><TrackControls {...controls} /></div>;
  }
  return <div className="studio-mini-controls" style={{ "--track-color": track.color || "#3b82f6" }} onDoubleClick={toggleOnEmptySpace}>
    <div className="studio-mini-title">{isRenaming ? (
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
      )}
      {!isRenaming && <span className="studio-model-badge" title={getTrackModelInfo(track.model).description}>{getTrackModelInfo(track.model).short}</span>}
    </div>
    <div className="studio-mini-actions">
      <button data-track-action="mute" aria-label={`Mute ${track.name}`} aria-pressed={!!track.muted} onClick={() => toggleMute(track.id)}><VolumeX size={12} /> Mute</button>
      <button data-track-action="solo" aria-label={`Solo ${track.name}`} aria-pressed={!!track.solo} onClick={() => toggleSolo(track.id)}><Headphones size={12} /> Solo</button>
      <button
        data-track-action="delete"
        aria-label={armedDelete ? `Confirm delete ${track.name}` : `Delete ${track.name}`}
        aria-pressed={armedDelete}
        title={armedDelete ? "Click again to delete this track" : "Delete track"}
        onClick={() => {
          if (!armedDelete) { setArmedDelete(true); return; }
          setArmedDelete(false);
          controls.handleDeleteTrack(track.id);
        }}
        onBlur={() => setArmedDelete(false)}
      ><Trash2 size={12} />{armedDelete ? " Delete?" : ""}</button>
      <button className="studio-track-menu-button" title="Track options" aria-label={`Options for ${track.name}`} aria-haspopup="dialog" onClick={() => setShowOptions(true)}><MoreHorizontal size={16} /></button>
    </div>
    <dialog ref={dialogRef} className="studio-track-options" aria-label={`Options for ${track.name}`} onKeyDown={event => event.stopPropagation()} onCancel={event => { event.preventDefault(); setShowOptions(false); }}>
      <TrackOptionsPanel {...controls} onClose={() => setShowOptions(false)} />
      {collapsed && <footer><button onClick={() => { setShowOptions(false); onToggleCollapsed(); }}>Expand waveform lane</button></footer>}
    </dialog>
  </div>;
}
