import { useEffect, useState } from 'react';
import axios from 'axios';
import { BACKEND_URL } from '../config';
import { Layers, Cpu, CheckCircle2, AlertTriangle, Clock, Sliders, Film, Loader2 } from 'lucide-react';
import { useLanguage } from '../i18n/LanguageContext';

const duration = (seconds) => {
  const total = Math.floor(seconds || 0);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
};

export default function GpuWorkloadStats() {
  const { t } = useLanguage();
  const [jobs, setJobs] = useState([]);

  useEffect(() => {
    let cancelled = false;
    let timer;
    let idleTicks = 0;
    const poll = async () => {
      if (document.hidden) {
        timer = setTimeout(poll, 3000);
        return;
      }
      let busy = false;
      try {
        const response = await axios.get(`${BACKEND_URL}/api/gpu-workload-stats`);
        const next = response.data.jobs || [];
        busy = next.some((job) => job.parts?.some((part) => ['queued', 'running'].includes(part.status)));
        if (!cancelled) setJobs(next);
      } catch {
        // Recover when backend is available
      } finally {
        idleTicks = busy ? 0 : Math.min(idleTicks + 1, 10);
        // Fast while a job runs; back off to ~6s when idle.
        if (!cancelled) timer = setTimeout(poll, idleTicks > 3 ? 6000 : 1500);
      }
    };
    poll();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, []);

  const active = jobs.filter((job) =>
    job.parts.some((part) => ['queued', 'running'].includes(part.status))
  );
  const visible = active.length ? active : jobs.slice(-1);
  if (!visible.length) return null;

  return (
    <section aria-label={t('gpuStats.ariaLabel')} className="w-full space-y-3">
      {visible.map((job) => {
        const totalChunks = job.parts.length;
        const finishedChunks = job.parts.filter((p) => p.status === 'finished').length;

        return (
          <div
            key={job.id}
            className="rounded-2xl border border-emerald-500/25 bg-dark-900/90 p-4 shadow-xl backdrop-blur-md"
          >
            {/* Header with model, file, and overall chunks status */}
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3 pb-2.5 border-b border-white/5 text-sm">
              <div className="flex items-center gap-2">
                <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-emerald-500/20 text-emerald-400">
                  <Cpu className="h-3.5 w-3.5" />
                </span>
                <span className="font-bold text-white tracking-wide">
                  {t('gpuStats.progressTitle', { model: job.model })}
                </span>
                <span className="inline-flex items-center gap-1 rounded-md bg-emerald-500/15 px-2 py-0.5 text-[11px] font-semibold text-emerald-300 border border-emerald-500/20">
                  <Layers className="h-3 w-3" />
                  {t('gpuStats.chunksDone', { done: finishedChunks, total: totalChunks })}
                </span>
              </div>
              <span
                className="text-xs text-gray-400 font-mono truncate max-w-xs"
                title={job.file}
              >
                {job.file}
              </span>
            </div>

            {/* Per-GPU Chunk Cards */}
            <div className="grid gap-3 md:grid-cols-2">
              {job.parts.map((part, index) => {
                const chunkNum = part.chunk_index || index + 1;
                const chunkTotal = part.total_chunks || totalChunks;
                const isFinished = part.status === 'finished';
                const isFailed = part.status === 'failed';
                const isRunning = part.status === 'running';

                return (
                  <div
                    key={index}
                    className={`rounded-xl p-3 space-y-2.5 transition-all border ${
                      isRunning
                        ? 'bg-dark-800/90 border-emerald-500/30 shadow-md shadow-emerald-500/5'
                        : isFinished
                        ? 'bg-dark-800/60 border-emerald-500/20'
                        : isFailed
                        ? 'bg-dark-800/60 border-red-500/30'
                        : 'bg-dark-800/40 border-white/5'
                    }`}
                  >
                    {/* Device & Chunk Label */}
                    <div className="flex items-center justify-between text-xs">
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono font-bold text-emerald-300">
                          {part.device}
                        </span>
                        <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] font-bold text-gray-300">
                          {t('gpuStats.chunkLabel', { num: chunkNum, total: chunkTotal })}
                        </span>
                      </div>

                      <div className="flex items-center gap-1.5">
                        {part.chunk_step && part.chunk_step !== 'Queued' && (
                          <span className="text-[11px] font-mono text-primary-400 truncate max-w-[140px]">
                            {part.chunk_step}
                          </span>
                        )}
                        <span
                          className={`font-semibold text-xs ${
                            isFinished
                              ? 'text-emerald-400'
                              : isFailed
                              ? 'text-red-400'
                              : isRunning
                              ? 'text-emerald-300'
                              : 'text-gray-400'
                          }`}
                        >
                          {isFinished
                            ? '100%'
                            : isFailed
                            ? t('gpuStats.failed')
                            : part.status === 'queued'
                            ? t('gpuStats.waiting')
                            : part.progress !== null
                            ? `${Math.floor(part.progress)}%`
                            : t('gpuStats.running')}
                        </span>
                      </div>
                    </div>

                    {/* Progress Bar */}
                    <div className="h-2 rounded-full bg-dark-950 overflow-hidden border border-white/5">
                      <div
                        className={`h-full transition-all duration-300 rounded-full ${
                          isFailed
                            ? 'bg-red-500'
                            : isFinished
                            ? 'bg-emerald-400'
                            : 'bg-gradient-to-r from-emerald-500 to-teal-400'
                        }`}
                        style={{
                          width: `${isFinished ? 100 : part.progress ?? (isRunning ? 5 : 0)}%`,
                        }}
                      />
                    </div>

                    {/* Chunk Audio & Time Details */}
                    <div className="flex justify-between items-center text-[11px] text-gray-400 font-mono">
                      <span className="flex items-center gap-1">
                        <Clock className="h-3 w-3 text-gray-500" />
                        {t('gpuStats.audio', { time: duration(part.assigned_seconds) })}
                      </span>
                      <span>
                        {isFinished ? t('gpuStats.finishedIn') : t('gpuStats.elapsed')}:{' '}
                        <strong className="text-gray-300">
                          {duration(part.elapsed_seconds)}
                        </strong>
                      </span>
                    </div>

                    {part.retries > 0 && (
                      <p className="flex items-center gap-1 text-[11px] text-amber-300">
                        <AlertTriangle className="h-3 w-3" /> {t('gpuStats.retried', { count: part.retries })}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Post-GPU Pipeline Stages */}
            <div className="mt-3 pt-3 border-t border-white/5 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-gray-300 flex items-center gap-1.5">
                  <Sliders className="h-3.5 w-3.5 text-primary-400" />
                  {t('gpuStats.pipelineTitle')}
                </span>
                {job.pipeline_step ? (
                  <span className="inline-flex items-center gap-1.5 font-medium text-amber-300 bg-amber-500/10 border border-amber-500/20 px-2 py-0.5 rounded-md text-[11px] animate-pulse">
                    <Loader2 className="h-3 w-3 animate-spin text-amber-400" />
                    {job.pipeline_step}
                  </span>
                ) : finishedChunks === totalChunks ? (
                  <span className="inline-flex items-center gap-1 font-medium text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 px-2 py-0.5 rounded-md text-[11px]">
                    <CheckCircle2 className="h-3 w-3" />
                    {t('gpuStats.allStagesComplete')}
                  </span>
                ) : null}
              </div>

              {/* Step Flow Indicators */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1 text-[11px]">
                {[
                  {
                    id: 'assembly',
                    label: t('gpuStats.stageAssembly'),
                    desc: t('gpuStats.stageAssemblyDesc'),
                    icon: Layers,
                    match: (step) => step && (step.includes('Assembling') || step.includes('cross-fading')),
                    isPast: (step) =>
                      step &&
                      (step.includes('Sync') ||
                        step.includes('silence') ||
                        step.includes('normaliz') ||
                        step.includes('loudnorm') ||
                        step.includes('video') ||
                        step.includes('audio file') ||
                        step.includes('instrumental')),
                  },
                  {
                    id: 'sync',
                    label: t('gpuStats.stageSync'),
                    desc: t('gpuStats.stageSyncDesc'),
                    icon: CheckCircle2,
                    match: (step) => step && (step.includes('Sync') || step.includes('silence')),
                    isPast: (step) =>
                      step &&
                      (step.includes('normaliz') ||
                        step.includes('loudnorm') ||
                        step.includes('video') ||
                        step.includes('audio file') ||
                        step.includes('instrumental')),
                  },
                  {
                    id: 'loudnorm',
                    label: t('gpuStats.stageLoudnorm'),
                    desc: t('gpuStats.stageLoudnormDesc'),
                    icon: Sliders,
                    match: (step) => step && (step.includes('normaliz') || step.includes('loudnorm')),
                    isPast: (step) =>
                      step &&
                      (step.includes('video') ||
                        step.includes('audio file') ||
                        step.includes('instrumental')),
                  },
                  {
                    id: 'mux',
                    label: t('gpuStats.stageMux'),
                    desc: t('gpuStats.stageMuxDesc'),
                    icon: Film,
                    match: (step) =>
                      step &&
                      (step.includes('video') ||
                        step.includes('audio file') ||
                        step.includes('instrumental')),
                    isPast: () => false,
                  },
                ].map((stage) => {
                  const { id, label, desc, icon: Icon, match, isPast } = stage;
                  const current = match(job.pipeline_step);
                  const completed =
                    isPast(job.pipeline_step) || (!job.pipeline_step && finishedChunks === totalChunks);

                  return (
                    <div
                      key={id}
                      className={`rounded-lg border p-2 transition-all ${
                        current
                          ? 'border-amber-500/50 bg-amber-500/10 shadow-sm shadow-amber-500/10'
                          : completed
                          ? 'border-emerald-500/30 bg-emerald-500/5'
                          : 'border-white/5 bg-dark-800/40 opacity-60'
                      }`}
                    >
                      <div className="flex items-center gap-1.5 font-medium">
                        {current ? (
                          <Loader2 className="h-3 w-3 animate-spin text-amber-400" />
                        ) : completed ? (
                          <CheckCircle2 className="h-3 w-3 text-emerald-400" />
                        ) : (
                          <Icon className="h-3 w-3 text-gray-500" />
                        )}
                        <span
                          className={`truncate ${
                            current
                              ? 'text-amber-200 font-bold'
                              : completed
                              ? 'text-emerald-300'
                              : 'text-gray-400'
                          }`}
                        >
                          {label}
                        </span>
                      </div>
                      <p className="mt-0.5 text-[10px] text-gray-400 truncate">{desc}</p>
                    </div>
                  );
                })}
              </div>
            </div>

            <p className="text-[11px] text-gray-500 mt-2.5 flex items-center gap-1">
              <span>ℹ️</span> {t('gpuStats.footerNote')}
            </p>
          </div>
        );
      })}
    </section>
  );
}
