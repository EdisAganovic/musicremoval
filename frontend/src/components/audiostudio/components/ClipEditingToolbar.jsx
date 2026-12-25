import { useState } from 'react';
import { Scissors, Copy, ClipboardPaste, SplitSquareHorizontal, VolumeX, ScissorsLineDashed, Trash2 } from 'lucide-react';
import { useLanguage } from '../../../i18n/LanguageContext';
import { StudioMenu } from './StudioMenu';
import { NumField } from './SelectionInspector';

// The one place for editing actions. They all act on the selection (or selected clip)
// of the tracks chosen under "Apply to"; Cut time always affects every track.
export function ClipEditingToolbar({ tracks, editor, onSilence, quickSilence, duration }) {
  const { t } = useLanguage();
  const [seconds, setSeconds] = useState(5);
  const { range, selectedTracks, setSelectedTracks } = editor;
  const cuts = editor.timeCuts?.length || 0;
  const focusName = tracks.find(track => track.id === editor.focusId)?.name || '';
  const scope = !selectedTracks.length ? t('st.clips.scopeOne')
    : selectedTracks.length === tracks.length ? t('st.clips.scopeAll') : t('st.clips.scopeSome', { n: selectedTracks.length });
  return <div className="studio-clip-toolbar" role="group" aria-label={t('st.clips.editing')}>
    <button onClick={() => editor.splitAt()} title={t('st.clips.splitHint')}><SplitSquareHorizontal size={14} />{t('st.clips.split')}</button>
    <button disabled={!range} onClick={onSilence} title={t('st.clips.silenceHint')}><VolumeX size={14} />{t('st.clips.silence')}</button>
    <button disabled={!range} onClick={() => editor.deleteRange(range.trackId, range.start, range.end)} title={t('st.clips.deleteHint')}><Trash2 size={14} />{t('st.clips.delete')}</button>
    <button disabled={!range} onClick={() => editor.cutTime(range.start, range.end)} title={t('st.clips.cutTimeHint')}><ScissorsLineDashed size={14} />{t('st.clips.cutTime')}</button>
    <span className="studio-inspector-sep" />
    <button disabled={!range} onClick={() => editor.copy(false)} title={`${t('st.clips.copy')} (Ctrl+C)`} aria-label={t('st.clips.copy')}><Copy size={14} /></button>
    <button disabled={!range} onClick={() => editor.copy(true)} title={`${t('st.clips.cutClipboard')} (Ctrl+X)`} aria-label={t('st.clips.cutClipboard')}><Scissors size={14} /></button>
    <button disabled={!editor.canPaste} onClick={editor.paste} title={t('st.clips.pasteHint', { name: focusName })} aria-label={t('st.clips.paste')}><ClipboardPaste size={14} /></button>
    <span className="studio-inspector-sep" />
    <StudioMenu label={t('st.clips.applyTo', { scope })} title={t('st.clips.applyToHint')}>
      <button aria-pressed={!selectedTracks.length} onClick={() => setSelectedTracks([])}>{t('st.clips.scopeOne')}</button>
      <button aria-pressed={selectedTracks.length === tracks.length} onClick={() => setSelectedTracks(tracks.map(track => track.id))}>{t('st.clips.scopeAll')}</button>
      <hr />
      {tracks.map(track => <label key={track.id}><input type="checkbox" checked={selectedTracks.includes(track.id)}
        onChange={e => { const { checked } = e.target; setSelectedTracks(ids => checked ? [...ids, track.id] : ids.filter(id => id !== track.id)); }} />{track.name}</label>)}
    </StudioMenu>
    <StudioMenu label={t('st.clips.more')} title={t('st.clips.moreHint')}>
      <label><input type="checkbox" checked={editor.autoFade} onChange={e => editor.setAutoFade(e.target.checked)} />{t('st.clips.autoFade')}</label>
      <button onClick={editor.applyFades}>{t('st.clips.applyFade')}</button>
      <hr />
      <div className="studio-menu-row">
        <NumField label={t('st.clips.silenceEdge')} value={seconds} step={1} min={0.1} max={Math.max(0.1, duration)} suffix="s" width={56} onCommit={setSeconds} />
      </div>
      <button onClick={() => quickSilence(editor.targetIds, 'start', seconds)}>{t('st.clips.silenceFirst', { sec: seconds })}</button>
      <button onClick={() => quickSilence(editor.targetIds, 'end', seconds)}>{t('st.clips.silenceLast', { sec: seconds })}</button>
    </StudioMenu>
    {cuts > 0 && <span className="studio-clip-cuts" title={t('st.clips.cutsHint')}>{t('st.clips.cutsCount', { n: cuts })}</span>}
  </div>;
}
