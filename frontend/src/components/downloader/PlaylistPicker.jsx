import { useMemo, useState } from 'react';
import { CheckSquare, Square, HardDrive, ListOrdered, Search } from 'lucide-react';
import { useLanguage } from '../../i18n/LanguageContext';
import { formatBytes } from './downloadOptionsLogic.js';

// Rough size per minute of media, to warn before a big playlist fills the disk
const MB_PER_MINUTE = { audio: 2.4, '': 70, 2160: 70, 1440: 35, 1080: 18, 720: 10, 480: 5, 360: 3 };

const estimateBytes = (videos, format, maxHeight) => {
  const perMinute = format === 'audio' ? MB_PER_MINUTE.audio : (MB_PER_MINUTE[maxHeight || ''] ?? 18);
  const seconds = videos.reduce((sum, v) => sum + (Number(v.duration_seconds) || 0), 0);
  return (seconds / 60) * perMinute * 1024 * 1024;
};

// The playlist's videos: pick which ones to download, see which you already have
export default function PlaylistPicker({ videos, selected, setSelected, owned, numberTracks, setNumberTracks, format, maxHeight, diskFree }) {
  const { t } = useLanguage();
  const [filter, setFilter] = useState('');
  const chosen = useMemo(() => new Set(selected), [selected]);
  const ownedCount = videos.filter((v) => owned[v.id]).length;

  const shown = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return q ? videos.filter((v) => (v.title || '').toLowerCase().includes(q)) : videos;
  }, [videos, filter]);

  const toggle = (id) => setSelected(chosen.has(id) ? selected.filter((x) => x !== id) : [...selected, id]);
  const selectedVideos = videos.filter((v) => chosen.has(v.id));
  const bytes = estimateBytes(selectedVideos, format, maxHeight);
  const tooBig = diskFree && bytes > diskFree * 0.9;
  const small = 'rounded-md bg-dark-800 px-2 py-1 text-[11px] font-bold text-gray-300 hover:text-white disabled:opacity-40';

  return (
    <div className="mt-3 rounded-xl border border-white/10 bg-dark-800/40">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/5 p-2.5">
        <p className="text-xs font-bold text-white">{t('dl.pl.selected', { count: selected.length, total: videos.length })}</p>
        <div className="flex flex-wrap gap-1">
          <button type="button" className={small} onClick={() => setSelected(videos.map((v) => v.id))}>{t('dl.pl.all')}</button>
          <button type="button" className={small} onClick={() => setSelected([])}>{t('dl.pl.none')}</button>
          <button type="button" className={small} disabled={!ownedCount} onClick={() => setSelected(selected.filter((id) => !owned[id]))}>{t('dl.pl.skipOwned', { count: ownedCount })}</button>
        </div>
      </div>

      {videos.length > 12 && (
        <label className="mx-2.5 mt-2 flex items-center gap-2 rounded-lg bg-dark-800 px-2.5 py-1.5 text-xs text-gray-400">
          <Search className="h-3.5 w-3.5" />
          <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder={t('dl.pl.search')} className="min-w-0 flex-1 bg-transparent text-white outline-none placeholder:text-gray-600" />
        </label>
      )}

      <ul className="max-h-80 overflow-y-auto p-1.5">
        {shown.map((v) => {
          const on = chosen.has(v.id);
          return (
            <li key={v.id}>
              <button type="button" onClick={() => toggle(v.id)} aria-pressed={on}
                className={`flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left transition hover:bg-white/5 ${on ? '' : 'opacity-50'}`}>
                {on ? <CheckSquare className="h-4 w-4 shrink-0 text-primary-400" /> : <Square className="h-4 w-4 shrink-0 text-gray-500" />}
                <span className="w-6 shrink-0 text-right font-mono text-[11px] text-gray-500">{v.index}</span>
                {v.thumbnail
                  ? <img src={v.thumbnail} alt="" loading="lazy" className="h-9 w-16 shrink-0 rounded object-cover" />
                  : <span className="h-9 w-16 shrink-0 rounded bg-dark-700" />}
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs text-white" title={v.title}>{v.title}</span>
                  <span className="flex gap-2 text-[10px] text-gray-500">
                    {v.duration && v.duration !== '0:00' && <span className="font-mono">{v.duration}</span>}
                    {owned[v.id] && <span className="rounded bg-emerald-500/10 px-1 font-bold text-emerald-300">{t('dl.pl.inLibrary')}</span>}
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/5 p-2.5 text-[11px]">
        <label className="flex cursor-pointer items-center gap-2 text-gray-300" title={t('dl.pl.numberHint')}>
          <input type="checkbox" checked={numberTracks} onChange={(e) => setNumberTracks(e.target.checked)} className="accent-primary-500" />
          <ListOrdered className="h-3.5 w-3.5" />{t('dl.pl.number')}
        </label>
        {bytes > 0 && (
          <span className={`flex items-center gap-1.5 ${tooBig ? 'font-bold text-red-300' : 'text-gray-400'}`}>
            <HardDrive className="h-3.5 w-3.5" />
            {t('dl.pl.size', { size: formatBytes(bytes) })}{diskFree ? ` · ${t('dl.pl.free', { size: formatBytes(diskFree) })}` : ''}
            {tooBig && ` · ${t('dl.pl.notEnough')}`}
          </span>
        )}
      </div>
    </div>
  );
}
