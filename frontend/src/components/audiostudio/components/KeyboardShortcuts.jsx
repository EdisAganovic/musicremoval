import { useEffect, useId, useRef, useState } from 'react';
import { Keyboard, X } from 'lucide-react';
import { useLanguage } from '../../../i18n/LanguageContext';

const groups = [
  ['playback', [
    ['Space', 'playPause'], ['Shift+Space', 'playSelection'], ['L', 'loop'],
  ]],
  ['editing', [
    ['V', 'select'], ['C', 'scissors'], ['S', 'split'], ['Z', 'silence'],
    ['Delete / Backspace / X', 'delete'], ['Shift+Delete', 'cutTime'],
    ['Ctrl+C', 'copy'], ['Ctrl+X', 'cut'], ['Ctrl+V', 'paste'],
    ['Ctrl+Z', 'undo'], ['Ctrl+Y / Ctrl+Shift+Z', 'redo'], ['Esc', 'clear'],
  ]],
  ['navigation', [
    ['F', 'zoom'], ['Ctrl+wheel', 'wheel'], ['← / →', 'arrows'],
    ['Ctrl+← / Ctrl+→', 'edge'], ['Shift+← / Shift+→', 'largeStep'],
    ['M', 'marker'], ['[ / ]', 'markers'],
  ]],
  ['mouse', [
    [null, 'dragSelection'], [null, 'moveClip'], [null, 'trimClip'], [null, 'collapse'],
  ]],
];

export function KeyboardShortcuts() {
  const { t } = useLanguage();
  const [open, setOpen] = useState(false);
  const dialogRef = useRef(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = dialogRef.current;
    if (open) dialog?.showModal();
    return () => dialog?.close();
  }, [open]);

  return <>
    <button type="button" onClick={() => setOpen(true)} title={t('st.shortcuts.title')}
      aria-haspopup="dialog" aria-expanded={open}>
      <Keyboard size={15} /><span>{t('st.shortcuts.button')}</span>
    </button>
    <dialog ref={dialogRef} className="studio-shortcuts" aria-labelledby={titleId}
      onKeyDown={e => e.stopPropagation()}
      onCancel={e => { e.preventDefault(); setOpen(false); }}
      onClick={e => { if (e.target === e.currentTarget) setOpen(false); }}>
      <div className="studio-shortcuts-content">
        <header>
          <h2 id={titleId}><Keyboard size={19} />{t('st.shortcuts.title')}</h2>
          <button type="button" autoFocus aria-label={t('st.shortcuts.close')} onClick={() => setOpen(false)}><X size={19} /></button>
        </header>
        <p className="studio-shortcuts-note">{t('st.shortcuts.note')}</p>
        <div className="studio-shortcuts-grid">
          {groups.map(([group, rows]) => <section key={group}>
            <h3>{t(`st.shortcuts.${group}`)}</h3>
            <dl>{rows.map(([keys, action]) => <div key={action}>
              {keys && <dt><kbd>{keys}</kbd></dt>}
              <dd>{t(`st.shortcuts.${action}`)}</dd>
            </div>)}</dl>
          </section>)}
        </div>
      </div>
    </dialog>
  </>;
}
