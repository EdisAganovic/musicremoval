import { useEffect, useRef, useState } from "react";
import { Headphones, MoreHorizontal, Trash2, VolumeX } from "lucide-react";
import { TrackControls } from "./TrackControls";
import { TrackOptionsPanel } from "./TrackOptionsPanel";
import { getTrackModelInfo } from "../utils/trackModels";
import { useLanguage } from "../../../i18n/LanguageContext";

export function TrackLaneControls({ collapsed, condensed = false, onToggleCollapsed, ...controls }) {
  const { t } = useLanguage();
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
          title={t("st.track.doubleClickRename")}
          className="cursor-text"
          onDoubleClick={() => { setEditingTrackId(track.id); setEditingName(track.name); }}
        >{track.name}</span>
      )}
      {!isRenaming && <span className="studio-model-badge" title={getTrackModelInfo(track.model).description}>{getTrackModelInfo(track.model).short}</span>}
    </div>
    <div className="studio-mini-actions">
      <button data-track-action="mute" aria-label={t("st.track.muteAria", { name: track.name })} aria-pressed={!!track.muted} onClick={() => toggleMute(track.id)}><VolumeX size={12} /> {t("st.track.mute")}</button>
      <button data-track-action="solo" aria-label={t("st.track.soloAria", { name: track.name })} aria-pressed={!!track.solo} onClick={() => toggleSolo(track.id)}><Headphones size={12} /> {t("st.track.solo")}</button>
      <button
        data-track-action="delete"
        aria-label={armedDelete ? t("st.track.confirmDeleteTrack") : t("st.track.deleteTrack")}
        aria-pressed={armedDelete}
        title={armedDelete ? t("st.track.confirmDeleteTrack") : t("st.track.deleteTrack")}
        onClick={() => {
          if (!armedDelete) { setArmedDelete(true); return; }
          setArmedDelete(false);
          controls.handleDeleteTrack(track.id);
        }}
        onBlur={() => setArmedDelete(false)}
      ><Trash2 size={12} />{armedDelete ? t("st.track.deleteConfirmQ") : ""}</button>
      <button className="studio-track-menu-button" title={t("st.track.options")} aria-label={t("st.track.optionsFor", { name: track.name })} aria-haspopup="dialog" onClick={() => setShowOptions(true)}><MoreHorizontal size={16} /></button>
    </div>
    <dialog ref={dialogRef} className="studio-track-options" aria-label={t("st.track.optionsFor", { name: track.name })} onKeyDown={event => event.stopPropagation()} onCancel={event => { event.preventDefault(); setShowOptions(false); }}>
      <TrackOptionsPanel {...controls} onClose={() => setShowOptions(false)} />
      {collapsed && <footer><button onClick={() => { setShowOptions(false); onToggleCollapsed(); }}>{t("st.track.expandLane")}</button></footer>}
    </dialog>
  </div>;
}
