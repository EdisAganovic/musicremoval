import { useState, useRef, useEffect, useMemo } from 'react';
import { Activity, CheckCircle2, AlertCircle, Loader2, ArrowUpRight, Radio } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { useLiveEvents } from '../contexts/LiveEventsContext';
import { useLanguage } from '../i18n/LanguageContext';
import { translate } from '../i18n';

const inferTabFromTask = (taskId, task) => {
  const step = (task?.current_step || task?.currentStep || '').toLowerCase();
  if (task?.download_info || step.includes('download') || step.includes('yt-dlp')) {
    return 'downloader';
  }
  if (task?.analysis_mode || step.includes('analyz') || step.includes('sharia') || step.includes('srt')) {
    return 'analyzer';
  }
  return 'separation';
};

const inferLabelFromTask = (taskId, task) => {
  if (task?.download_info?.filename) {
    return task.download_info.filename.split(/[\\/]/).pop();
  }
  if (task?.filename) return task.filename;
  if (task?.file_path) return task.file_path.split(/[\\/]/).pop();
  return translate('tray.taskFallback', { id: String(taskId).slice(0, 8) });
};

export default function GlobalJobTray({ onNavigateTab }) {
  const { t } = useLanguage();
  const { connected, tasks, queue, queueProcessing } = useLiveEvents();
  const [open, setOpen] = useState(false);
  const containerRef = useRef(null);

  useEffect(() => {
    const handleClickOutside = (e) => {
      if (containerRef.current && !containerRef.current.contains(e.target)) {
        setOpen(false);
      }
    };
    if (open) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [open]);

  const { activeTasks, recentTasks } = useMemo(() => {
    const entries = Object.entries(tasks || {}).map(([id, data]) => ({
      id,
      ...(data || {}),
    }));
    const active = entries.filter((t) =>
      ['processing', 'pending', 'uploading', 'queued'].includes(t.status)
    );
    const recent = entries
      .filter((t) => ['completed', 'failed', 'error'].includes(t.status))
      .slice(-4)
      .reverse();
    return { activeTasks: active, recentTasks: recent };
  }, [tasks]);

  const totalActive = activeTasks.length + (queueProcessing ? queue.length : 0);

  return (
    <div className="relative" ref={containerRef}>
      <button
        onClick={() => setOpen((v) => !v)}
        className={`flex items-center gap-2 px-2.5 py-1.5 rounded-lg border text-xs font-semibold transition-all ${
          totalActive > 0
            ? 'bg-primary-500/15 border-primary-500/40 text-primary-300 hover:bg-primary-500/25'
            : 'bg-dark-800/80 border-white/10 text-gray-300 hover:bg-dark-700 hover:text-white'
        }`}
        title={connected ? t('tray.wsConnected') : t('tray.wsFallback')}
      >
        <span
          className={`w-2 h-2 rounded-full ${
            connected ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.8)]' : 'bg-amber-400'
          }`}
        />
        <span className="hidden sm:inline">{connected ? t('tray.live') : t('tray.polling')}</span>
        {totalActive > 0 ? (
          <span className="flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-primary-500 text-white text-[10px] font-bold">
            <Loader2 className="w-3 h-3 animate-spin" />
            {totalActive}
          </span>
        ) : (
          <Activity className="w-3.5 h-3.5 text-gray-400" />
        )}
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: 8, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.98 }}
            transition={{ duration: 0.12 }}
            className="absolute right-0 mt-2 w-80 sm:w-96 rounded-xl bg-dark-900/95 backdrop-blur-xl border border-white/15 shadow-2xl z-50 overflow-hidden"
          >
            <div className="flex items-center justify-between px-4 py-3 border-b border-white/10 bg-dark-800/60">
              <div className="flex items-center gap-2">
                <Radio className={`w-4 h-4 ${connected ? 'text-emerald-400' : 'text-amber-400'}`} />
                <span className="text-xs font-bold uppercase tracking-wider text-white">
                  {t('tray.liveActivity')}
                </span>
              </div>
              <span className="text-[11px] text-gray-400">
                {connected ? t('tray.wsStream') : t('tray.httpFallback')}
              </span>
            </div>

            <div className="max-h-80 overflow-y-auto p-3 space-y-2.5">
              {activeTasks.length === 0 && recentTasks.length === 0 && queue.length === 0 && (
                <div className="text-center py-6 text-xs text-gray-500">
                  {t('tray.noJobs')}
                </div>
              )}

              {activeTasks.map((task) => {
                const pct = Math.max(0, Math.min(100, Number(task.progress || 0)));
                const targetTab = inferTabFromTask(task.id, task);
                return (
                  <div
                    key={task.id}
                    className="p-2.5 rounded-lg bg-dark-800/70 border border-white/10 space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-white truncate">
                        {inferLabelFromTask(task.id, task)}
                      </span>
                      <button
                        onClick={() => {
                          onNavigateTab?.(targetTab);
                          setOpen(false);
                        }}
                        className="shrink-0 flex items-center gap-0.5 text-[11px] text-primary-400 hover:text-primary-300 font-semibold"
                      >
                        {t('tray.open')} <ArrowUpRight className="w-3 h-3" />
                      </button>
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-gray-400">
                      <span className="truncate">{task.current_step || task.currentStep || t('tray.processing')}</span>
                      <span className="font-mono text-emerald-400 ml-2">{Math.round(pct)}%</span>
                    </div>
                    <div className="h-1.5 w-full bg-dark-700 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-gradient-to-r from-primary-500 to-emerald-400 transition-all duration-300"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}

              {queue.length > 0 && (
                <div className="p-2.5 rounded-lg bg-dark-800/50 border border-white/5 flex items-center justify-between">
                  <span className="text-xs text-gray-300">
                    {t('tray.downloadQueue')} <strong className="text-white">{queue.length}</strong> {t('tray.itemCount', { count: queue.length, plural: queue.length === 1 ? '' : 's' })}
                  </span>
                  <button
                    onClick={() => {
                      onNavigateTab?.('downloader');
                      setOpen(false);
                    }}
                    className="text-[11px] text-primary-400 hover:text-primary-300 font-semibold flex items-center gap-0.5"
                  >
                    {t('tray.view')} <ArrowUpRight className="w-3 h-3" />
                  </button>
                </div>
              )}

              {recentTasks.length > 0 && (
                <div className="pt-1 space-y-1.5">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-gray-500 px-1">
                    {t('tray.recent')}
                  </p>
                  {recentTasks.map((task) => {
                    const isErr = task.status === 'failed' || task.status === 'error';
                    const targetTab = inferTabFromTask(task.id, task);
                    return (
                      <div
                        key={task.id}
                        className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-dark-800/40 border border-white/5 text-xs"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          {isErr ? (
                            <AlertCircle className="w-3.5 h-3.5 text-red-400 shrink-0" />
                          ) : (
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                          )}
                          <span className="text-gray-300 truncate">{inferLabelFromTask(task.id, task)}</span>
                        </div>
                        <button
                          onClick={() => {
                            onNavigateTab?.(targetTab);
                            setOpen(false);
                          }}
                          className="text-[11px] text-gray-400 hover:text-white shrink-0"
                        >
                          {t('tray.open')}
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
