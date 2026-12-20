import { Scissors, Copy, ClipboardPaste, VolumeX, ZoomIn, ScissorsLineDashed } from 'lucide-react';
import { useState } from 'react';
import { useLanguage } from '../../../i18n/LanguageContext';

export function ClipEditingToolbar({ tracks, editor, zoomSelection }) {
  const { t } = useLanguage();
  const [allStems, setAllStems] = useState(false);
  const silence = () => { if (editor.range) editor.silenceRange(editor.range.trackId, editor.range.start, editor.range.end, allStems); };
  const cutTime = () => { if (editor.range) editor.cutTime(editor.range.start, editor.range.end); };
  const cuts = editor.timeCuts?.length || 0;
  return <div className="studio-clip-toolbar" role="group" aria-label={t('st.clips.editing')}>
    <select aria-label={t('st.clips.pasteTarget')} value={editor.focusId || ''} onChange={e => editor.setFocusTrack(e.target.value)}>
      {tracks.map(track => <option key={track.id} value={track.id}>{track.name}</option>)}
    </select>
    <button onClick={() => editor.splitAt()} title={t('st.clips.splitHint')}><Scissors size={14} />{t('st.clips.split')}</button>
    <button disabled={!editor.range} onClick={silence} title={t('st.clips.silenceHint')}><VolumeX size={14} />{t('st.clips.silence')}</button>
    <label title={t('st.clips.allStemsHint')}><input type="checkbox" checked={allStems} onChange={e => setAllStems(e.target.checked)} />{t('st.clips.allStems')}</label>
    <button disabled={!editor.range} onClick={cutTime} title={t('st.clips.cutTimeHint')}><ScissorsLineDashed size={14} />{t('st.clips.cutTime')}</button>
    {cuts > 0 && <span className="studio-clip-cuts" title={t('st.clips.cutsHint')}>{t('st.clips.cutsCount', { n: cuts })}</span>}
    <button disabled={!editor.range} onClick={() => editor.copy(false)} title="Ctrl+C"><Copy size={14} />{t('st.clips.copy')}</button>
    <button disabled={!editor.range} onClick={() => editor.copy(true)} title="Ctrl+X"><Scissors size={14} />{t('st.clips.cutClipboard')}</button>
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
