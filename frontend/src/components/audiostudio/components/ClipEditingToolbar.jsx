import { Scissors, Copy, ClipboardPaste, Trash2, ZoomIn } from 'lucide-react';
import { useLanguage } from '../../../i18n/LanguageContext';

export function ClipEditingToolbar({ tracks, editor, zoomSelection }) {
  const { t } = useLanguage();
  const remove = ripple => { if (editor.range) editor.deleteRange(editor.range.trackId, editor.range.start, editor.range.end, ripple); };
  return <div className="studio-clip-toolbar" role="group" aria-label={t('st.clips.editing')}>
    <select aria-label={t('st.clips.pasteTarget')} value={editor.focusId || ''} onChange={e => editor.setFocusTrack(e.target.value)}>
      {tracks.map(track => <option key={track.id} value={track.id}>{track.name}</option>)}
    </select>
    <button onClick={() => editor.splitAt()} title={t('st.clips.splitHint')}><Scissors size={14} />{t('st.clips.split')}</button>
    <button disabled={!editor.range} onClick={() => remove(false)}><Trash2 size={14} />{t('st.clips.delete')}</button>
    <button disabled={!editor.range} onClick={() => remove(true)} title={t('st.clips.rippleHint')}>{t('st.clips.ripple')}</button>
    <button disabled={!editor.range} onClick={() => editor.copy(false)} title="Ctrl+C"><Copy size={14} />{t('st.clips.copy')}</button>
    <button disabled={!editor.range} onClick={() => editor.copy(true)} title="Ctrl+X"><Scissors size={14} />{t('st.clips.cut')}</button>
    <button disabled={!editor.canPaste} onClick={editor.paste} title={t('st.clips.pasteHint')}><ClipboardPaste size={14} />{t('st.clips.paste')}</button>
    <label><input type="checkbox" checked={editor.autoFade} onChange={e => editor.setAutoFade(e.target.checked)} />{t('st.clips.autoFade')}</label>
    <button onClick={editor.applyFades}>{t('st.clips.applyFade')}</button>
    <button disabled={!editor.range} onClick={zoomSelection}><ZoomIn size={14} />{t('st.clips.zoom')}</button>
    <details><summary>{t('st.clips.group')} ({editor.selectedTracks.length})</summary>
      <div className="studio-clip-group-menu">
        <button onClick={() => editor.setSelectedTracks(tracks.map(t => t.id))}>{t('st.clips.all')}</button>
        <button onClick={() => editor.setSelectedTracks([])}>{t('st.clips.none')}</button>
        {tracks.map(track => <label key={track.id}><input type="checkbox" checked={editor.selectedTracks.includes(track.id)}
          onChange={e => editor.setSelectedTracks(ids => e.target.checked ? [...ids, track.id] : ids.filter(id => id !== track.id))} />{track.name}</label>)}
      </div>
    </details>
  </div>;
}
