import { useEffect, useMemo, useRef, useState } from 'react';
import axios from 'axios';
import { toast } from 'react-hot-toast';
import { BACKEND_URL } from '../../config';
import { getNotifyEnabled } from '../../utils/useSeparationAlerts.js';
import { ChevronDown, FolderOpen, Play, Pause, Search, AudioLines, RotateCcw, X, CheckCheck } from 'lucide-react';
import { useLanguage } from '../../i18n/LanguageContext';
import QueueStages from './QueueStages.jsx';
import { formatBytes, formatClock } from './downloadOptionsLogic.js';

const FILTER_KEY = 'downloader.queueFilter';
const OPEN_KEY = 'downloader.queueOpen';
const FILTERS = ['notDone', 'working', 'waiting', 'failed', 'done', 'all'];
const GROUPS_KEY = 'downloader.queueClosedGroups';

const isFailed = (item) => item.status === 'failed' || item.status === 'cancelled';
// Downloaded, but its separation is still waiting or running in the Separation queue
const separating = (item) => item.status === 'completed' && !!item.separation && !['completed', 'failed', 'cancelled', 'unknown'].includes(item.separation.status);
const isDone = (item) => item.status === 'completed' && !separating(item);
const matches = (filter, item) => {
  switch (filter) {
    case 'notDone': return !isDone(item);
    case 'working': return item.status === 'downloading' || separating(item);
    case 'waiting': return item.status === 'pending';
    case 'failed': return isFailed(item);
    case 'done': return isDone(item);
    default: return true;
  }
};
// Working first, then waiting in queue order, then failed, then done (newest first)
const rank = (item) => (item.status === 'downloading' ? 0 : separating(item) ? 0.5 : item.status === 'pending' ? 1 : isFailed(item) ? 2 : 3);
const fileName = (path) => (path || '').split(/[\\/]/).pop();

const loadFilter = () => {
  const saved = localStorage.getItem(FILTER_KEY);
  return FILTERS.includes(saved) ? saved : 'notDone';
};

// The download queue: what is done, what is running, what waits and what failed
export default function QueuePanel({ queue, processing, activeDownloads, onRetry, onRemove, onRemoveMany, onClear, onStart, onStop, onPlay, onOpenFolder, onSeparate }) {
  const { t } = useLanguage();
  const [filter, setFilterState] = useState(loadFilter);
  const [open, setOpenState] = useState(() => localStorage.getItem(OPEN_KEY) !== 'false');
  const [search, setSearch] = useState('');
  const [now, setNow] = useState(() => Date.now());
  const [concurrency, setConcurrency] = useState(1);
  const [closedGroups, setClosedGroups] = useState(() => {
    try { return JSON.parse(localStorage.getItem(GROUPS_KEY)) || []; } catch { return []; }
  });
  const toggleGroup = (g) => {
    const next = closedGroups.includes(g) ? closedGroups.filter((x) => x !== g) : [...closedGroups, g];
    setClosedGroups(next);
    localStorage.setItem(GROUPS_KEY, JSON.stringify(next));
  };

  useEffect(() => {
    axios.get(`${BACKEND_URL}/api/settings/download-concurrency`).then((res) => setConcurrency(res.data?.value || 1)).catch(() => {});
  }, []);
  const changeConcurrency = (value) => {
    setConcurrency(value);
    axios.post(`${BACKEND_URL}/api/settings/download-concurrency`, { value }).catch(() => {});
  };

  // When a run ends with nothing left to do: one summary, with Retry if something failed
  const runStart = useRef(null);
  const wasProcessing = useRef(processing);
  useEffect(() => {
    if (processing && !wasProcessing.current) runStart.current = Date.now() / 1000 - 5;
    if (!processing && wasProcessing.current && runStart.current) {
      const leftover = queue.some((i) => i.status === 'pending' || i.status === 'downloading');
      const ran = queue.filter((i) => (i.finished_at || 0) >= runStart.current);
      if (!leftover && ran.length) {
        const done = ran.filter((i) => i.status === 'completed').length;
        const failedIds = ran.filter(isFailed).map((i) => i.queue_id);
        const groups = [...new Set(ran.map((i) => i.group).filter(Boolean))];
        const name = groups.length === 1 ? groups[0] : t('dl.queueTitle');
        const text = failedIds.length ? t('dl.q.summaryFailed', { name, done, failed: failedIds.length }) : t('dl.q.summary', { name, done });
        toast((tt) => (
          <span className="flex items-center gap-3 text-sm">
            <span>{text}</span>
            {failedIds.length > 0 && <button className="rounded-md bg-amber-500 px-2 py-1 text-xs font-bold text-dark-950" onClick={() => { toast.dismiss(tt.id); onRetry(); }}>{t('dl.q.retryShort')}</button>}
          </span>
        ), { duration: 10000, icon: failedIds.length ? '⚠️' : '✅' });
        if (getNotifyEnabled() && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
          try { new Notification(t('dl.q.summaryTitle'), { body: text }); } catch { /* not allowed here */ }
        }
      }
      runStart.current = null;
    }
    wasProcessing.current = processing;
  }, [processing, queue, t, onRetry]);

  const setFilter = (f) => { setFilterState(f); localStorage.setItem(FILTER_KEY, f); };
  const setOpen = (v) => { setOpenState(v); localStorage.setItem(OPEN_KEY, String(v)); };

  const counts = useMemo(() => Object.fromEntries(FILTERS.map((f) => [f, queue.filter((i) => matches(f, i)).length])), [queue]);
  const working = counts.working;

  // A clock for "running 2:10" and the time left, only while something runs
  useEffect(() => {
    if (!working) return undefined;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [working]);

  // Place in line for waiting items (queue order)
  const lineOf = useMemo(() => {
    const map = {};
    queue.filter((i) => i.status === 'pending').forEach((i, n) => { map[i.queue_id] = n + 1; });
    return map;
  }, [queue]);

  // Time left: average time of finished items × what is still to do
  const timeLeft = useMemo(() => {
    const took = queue.filter((i) => i.status === 'completed' && i.started_at && i.finished_at).map((i) => i.finished_at - i.started_at);
    const downloading = queue.filter((i) => i.status === 'downloading').length;
    if (!took.length || !(counts.waiting + downloading)) return null;
    const avg = took.reduce((a, b) => a + b, 0) / took.length;
    const running = queue.find((i) => i.status === 'downloading' && i.started_at);
    const runningLeft = running ? Math.max(0, avg - (now / 1000 - running.started_at)) : 0;
    const left = counts.waiting * avg + runningLeft;
    return left >= 1 ? left : null;
  }, [queue, counts, now]);

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return queue
      .map((item, index) => ({ item, index }))
      .filter(({ item }) => matches(filter, item) && (!q || (item.title || item.url || '').toLowerCase().includes(q)))
      .sort((a, b) => {
        const r = rank(a.item) - rank(b.item);
        if (r) return r;
        if (isDone(a.item)) return (b.item.finished_at || 0) - (a.item.finished_at || 0);
        return a.index - b.index;
      })
      .map(({ item }) => item);
  }, [queue, filter, search]);

  // Playlists get their own block; single videos share one
  const grouped = useMemo(() => {
    const order = [];
    const byKey = {};
    shown.forEach((item) => {
      const key = item.group || '';
      if (!byKey[key]) { byKey[key] = []; order.push(key); }
      byKey[key].push(item);
    });
    return order.map((key) => ({ key, items: byKey[key], all: queue.filter((i) => (i.group || '') === key) }));
  }, [shown, queue]);

  const renderItem = (item) => {
    const live = item.status === 'downloading' ? activeDownloads.find((d) => d.task_id === item.task_id) : null;
    const took = item.started_at && item.finished_at ? item.finished_at - item.started_at : null;
    const separated = (item.separation?.result_files || item.separated_files || []).filter(Boolean);
    return (
      <div key={item.queue_id} className={`flex items-center justify-between gap-3 border-b border-white/5 px-4 py-2.5 last:border-b-0 ${item.status === 'downloading' ? 'bg-primary-500/5' : ''}`}>
        <div className="min-w-0 flex-1">
          <p className="truncate text-xs font-medium text-white" title={item.title || item.url}>{item.title || item.url}</p>

          {item.status === 'pending' && <p className="text-[10px] text-gray-500">{t('dl.q.inLine', { n: lineOf[item.queue_id] })} · {item.format_type}{item.auto_separate ? ` · ${t('dl.stage.thenSeparate')}` : ''}</p>}

          {isFailed(item) && <>
            <p className="text-[10px] text-red-300">{item.status === 'cancelled' ? t('dl.q.cancelled') : t('dl.q.failed')}{item.attempts > 1 ? ` · ${t('dl.q.attempts', { count: item.attempts })}` : ''}</p>
            {item.error && <p className="truncate text-[10px] text-red-300/80" title={item.error}>{item.error}</p>}
          </>}

          {live && /try|problem|retry/i.test(live.current_step || '') && <p className="text-[10px] text-amber-300">{live.current_step}</p>}
          {(live || item.status === 'completed') && <QueueStages item={item} live={live} />}
          {item.status === 'downloading' && item.started_at && <p className="mt-0.5 text-[10px] text-gray-500">{t('dl.q.running', { time: formatClock(now / 1000 - item.started_at) })}</p>}

          {item.status === 'completed' && (took || item.file_size) && (
            <p className="mt-0.5 text-[10px] text-gray-500">{[took ? t('dl.q.took', { time: formatClock(took) }) : '', item.file_size ? formatBytes(item.file_size) : '', item.height ? `${item.height}p` : ''].filter(Boolean).join(' · ')}</p>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {item.status === 'completed' && item.file && <>
            <IconBtn title={t('dl.play')} onClick={() => onPlay(item.file)}><Play className="h-3.5 w-3.5" /></IconBtn>
            <IconBtn title={t('dl.q.openFolder')} onClick={() => onOpenFolder(item.file)}><FolderOpen className="h-3.5 w-3.5" /></IconBtn>
            {separated.length > 0
              ? <IconBtn title={t('dl.q.openSeparated', { name: fileName(separated[0]) })} onClick={() => onOpenFolder(separated[0])}><AudioLines className="h-3.5 w-3.5 text-emerald-300" /></IconBtn>
              : <IconBtn title={t('dl.openInSeparation')} onClick={() => onSeparate?.(item.file)}><AudioLines className="h-3.5 w-3.5" /></IconBtn>}
          </>}
          {isFailed(item) && <>
            <button onClick={() => onRetry(item.queue_id)} className="flex items-center gap-1 px-1 text-xs font-bold text-amber-300 hover:text-amber-200"><RotateCcw className="h-3 w-3" />{t('dl.retry')}</button>
            <button onClick={() => onRemove(item.queue_id)} className="px-1 text-xs text-red-400">{t('dl.remove')}</button>
          </>}
          {item.status === 'pending' && <button onClick={() => onRemove(item.queue_id)} className="px-1 text-xs text-red-400">{t('dl.remove')}</button>}
        </div>
      </div>
    );
  };

  const total = queue.length;
  const donePct = total ? (counts.done / total) * 100 : 0;
  const failPct = total ? (counts.failed / total) * 100 : 0;
  
  return (
    <section className={`flex min-h-0 flex-col rounded-2xl border border-white/10 bg-dark-900/60 shadow-xl ${open ? 'xl:flex-1' : ''}`}>
      <div className="p-3">
        <div className="flex items-center justify-between gap-2">
          <button type="button" onClick={() => setOpen(!open)} className="group flex items-center gap-1.5 text-left" title={open ? t('dl.q.collapse') : t('dl.q.expand')} aria-expanded={open}>
            <ChevronDown className={`h-4 w-4 text-gray-500 transition group-hover:text-white ${open ? '' : '-rotate-90'}`} />
            <span className="font-bold text-white">{t('dl.queueTitle')}</span>
          </button>
          {processing
            ? <span className="flex items-center gap-1.5 rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10px] font-bold text-emerald-300"><span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />{t('dl.q.stateRunning')}</span>
            : counts.waiting > 0 && <span className="flex items-center gap-1.5 rounded-full bg-amber-500/10 px-2 py-0.5 text-[10px] font-bold text-amber-300"><Pause className="h-2.5 w-2.5" />{t('dl.q.statePaused')}</span>}
        </div>

        {total > 0 && (
          <div className="mt-3 grid grid-cols-2 gap-2">
            <ActionBtn onClick={processing ? onStop : onStart} disabled={!processing && !counts.waiting}
              title={processing ? t('dl.q.pauseHint') : t('dl.q.startHint')}
              tone={processing ? 'amber' : 'green'}
              icon={processing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4 fill-current" />}
              label={processing ? t('dl.pause') : (counts.done || counts.failed ? t('dl.q.resume') : t('dl.start'))}
              count={!processing ? counts.waiting : 0} />
            <ActionBtn onClick={onClear} disabled={!counts.done && !counts.failed} title={t('dl.q.clearHint')} tone="plain"
              icon={<CheckCheck className="h-4 w-4" />} label={t('dl.q.clearShort')} count={counts.done + counts.failed} />
            {counts.failed > 0 && (
              <ActionBtn wide onClick={() => onRetry()} title={t('dl.q.retryHint')} tone="amber"
                icon={<RotateCcw className="h-4 w-4" />} label={t('dl.q.retryShort')} count={counts.failed} />
            )}
          </div>
        )}

        {total > 0 && <>
          <p className="mt-2 text-xs text-gray-400">
            <span className="font-bold text-white">{t('dl.q.doneOf', { done: counts.done, total })}</span>
            {working > 0 && <> · <span className="text-primary-200">{t('dl.q.workingN', { count: working })}</span></>}
            {counts.waiting > 0 && <> · {t('dl.q.waitingN', { count: counts.waiting })}</>}
            {counts.failed > 0 && <> · <span className="text-red-300">{t('dl.q.failedN', { count: counts.failed })}</span></>}
            {timeLeft !== null && <> · {t('dl.q.timeLeft', { time: formatClock(timeLeft) })}</>}
          </p>
          <div className="mt-1.5 flex h-1.5 overflow-hidden rounded-full bg-dark-700" aria-hidden="true">
            <div className="h-full bg-emerald-500" style={{ width: `${donePct}%` }} />
            <div className="h-full bg-red-500/70" style={{ width: `${failPct}%` }} />
          </div>
        </>}
        {open && (
          <div className="mt-2 flex items-center justify-between gap-2 text-[11px] text-gray-400" title={t('dl.q.atOnceHint')}>
            <span>{t('dl.q.atOnce')}</span>
            <span className="flex gap-1" role="radiogroup" aria-label={t('dl.q.atOnce')}>
              {[1, 2, 3].map((n) => (
                <button key={n} type="button" role="radio" aria-checked={concurrency === n} onClick={() => changeConcurrency(n)}
                  className={`h-6 w-7 rounded-md font-bold ${concurrency === n ? 'bg-primary-600 text-white' : 'bg-dark-800 text-gray-400 hover:text-white'}`}>{n}</button>
              ))}
            </span>
          </div>
        )}

        {open && total > 0 && (
          <div className="mt-3 grid grid-cols-3 gap-1" role="tablist" aria-label={t('dl.q.filterAria')}>
            {FILTERS.map((f) => (
              <button key={f} role="tab" aria-selected={filter === f} onClick={() => setFilter(f)}
                className={`flex items-center justify-between rounded-lg px-2.5 py-1.5 text-xs font-bold transition ${filter === f ? 'bg-primary-600 text-white' : 'bg-dark-800 text-gray-400 hover:text-white'} ${!counts[f] && filter !== f ? 'opacity-50' : ''}`}>
                {t(`dl.q.filter.${f}`)} <span className="opacity-70">{counts[f]}</span>
              </button>
            ))}
          </div>
        )}
        {open && total > 15 && (
          <label className="mt-2 flex items-center gap-2 rounded-lg bg-dark-800 px-2.5 py-1.5 text-xs text-gray-400">
            <Search className="h-3.5 w-3.5" />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('dl.q.search')} className="min-w-0 flex-1 bg-transparent text-white outline-none placeholder:text-gray-600" />
            {search && <button onClick={() => setSearch('')} aria-label={t('dl.q.clearSearch')}><X className="h-3.5 w-3.5" /></button>}
          </label>
        )}
        {open && filter === 'waiting' && counts.waiting > 1 && (
          <button onClick={() => onRemoveMany(queue.filter((i) => i.status === 'pending').map((i) => i.queue_id))} className="mt-2 text-[11px] font-bold text-red-400 hover:text-red-300">{t('dl.q.removeWaiting', { count: counts.waiting })}</button>
        )}
      </div>

      {open && (
        <div className="max-h-[70vh] min-h-0 flex-1 overflow-y-auto border-t border-white/5 xl:max-h-none">
          {!shown.length && <p className="px-4 py-6 text-center text-xs text-gray-500">{total ? t('dl.q.emptyFilter') : t('dl.q.empty')}</p>}
          {grouped.map(({ key, items, all }) => {
            if (!key && grouped.length === 1) return items.map(renderItem);
            const closed = closedGroups.includes(key);
            const gDone = all.filter((x) => x.status === 'completed').length;
            const gFailed = all.filter(isFailed).map((x) => x.queue_id);
            const gWaiting = all.filter((x) => x.status === 'pending').map((x) => x.queue_id);
            return (
              <div key={key || '_single'} className="border-b border-white/5">
                <div className="sticky top-0 z-10 flex items-center gap-2 bg-dark-900/95 px-3 py-2 backdrop-blur">
                  <button type="button" onClick={() => toggleGroup(key)} className="flex min-w-0 flex-1 items-center gap-1.5 text-left" aria-expanded={!closed}>
                    <ChevronDown className={`h-3.5 w-3.5 shrink-0 text-gray-500 transition ${closed ? '-rotate-90' : ''}`} />
                    <span className="truncate text-xs font-bold text-white">{key || t('dl.q.singleVideos')}</span>
                    <span className="shrink-0 text-[11px] text-gray-500">{gDone}/{all.length}</span>
                  </button>
                  {gFailed.length > 0 && <button type="button" onClick={() => gFailed.forEach((id) => onRetry(id))} title={t('dl.q.retryHint')} className="shrink-0 text-[11px] font-bold text-amber-300 hover:text-amber-200"><RotateCcw className="mr-0.5 inline h-3 w-3" />{gFailed.length}</button>}
                  {gWaiting.length > 0 && <button type="button" onClick={() => onRemoveMany(gWaiting)} title={t('dl.q.removeWaiting', { count: gWaiting.length })} className="shrink-0 text-gray-500 hover:text-red-300"><X className="h-3.5 w-3.5" /></button>}
                </div>
                <div className="mx-3 mb-1 h-0.5 overflow-hidden rounded-full bg-dark-700"><div className="h-full bg-emerald-500" style={{ width: `${all.length ? (gDone / all.length) * 100 : 0}%` }} /></div>
                {!closed && items.map(renderItem)}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

const IconBtn = ({ title, onClick, children }) => (
  <button type="button" title={title} aria-label={title} onClick={onClick} className="rounded-md p-1.5 text-gray-400 hover:bg-white/10 hover:text-white">{children}</button>
);

const TONES = {
  green: 'border-emerald-500/50 bg-emerald-600 text-white hover:bg-emerald-500',
  amber: 'border-amber-500/40 bg-amber-500/10 text-amber-100 hover:bg-amber-500/20',
  plain: 'border-white/15 bg-dark-800 text-gray-100 hover:border-white/30 hover:bg-dark-700',
};

// Queue actions: same size, same type, icon + label + count, easy to read at a glance
const ActionBtn = ({ onClick, disabled, title, tone, icon, label, count, wide }) => (
  <button type="button" onClick={onClick} disabled={disabled} title={title}
    className={`${wide ? 'col-span-2 ' : ''}flex h-11 min-w-0 items-center justify-center gap-2 rounded-xl border px-3 text-sm font-bold transition disabled:cursor-not-allowed disabled:opacity-40 ${TONES[tone]}`}>
    <span className="shrink-0">{icon}</span>
    <span className="truncate">{label}</span>
    {count > 0 && <span className="shrink-0 rounded-md bg-black/25 px-1.5 py-0.5 text-xs font-bold tabular-nums">{count}</span>}
  </button>
);
