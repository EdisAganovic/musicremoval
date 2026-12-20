import { Check, Loader2, X } from 'lucide-react';
import { useLanguage } from '../../i18n/LanguageContext';
import { SEPARATION_MODELS } from './downloadOptionsLogic.js';

const modelLabel = (id) => SEPARATION_MODELS.find((m) => m.id === id)?.label || id || '';

// Backend stage → which step of the strip is running
const STEP_OF_STAGE = { fetching: 'download', downloading: 'download', merging: 'join', finalizing: 'join', done: 'join' };

// One queue item's stages: Download › Join › Separate › Done, with what is happening right now.
// Separation runs in the Separation queue after the download; its live state comes as item.separation.
export default function QueueStages({ item, live }) {
  const { t } = useLanguage();
  const separate = !!item.auto_separate;
  const sep = item.separation;
  const model = item.options?.separation_model || 'both';
  const steps = ['download', 'join', ...(separate ? ['separate'] : []), 'done'];
  const sepIndex = steps.indexOf('separate');

  let current = -1; // index of the running step; steps.length = all done
  let failed = false;
  let pct = null;
  let detail = '';

  if (live) {
    current = Math.max(0, steps.indexOf(STEP_OF_STAGE[live.stage] || 'download'));
    pct = typeof live.stage_progress === 'number' ? Math.round(live.stage_progress) : null;
    const info = live.download_info || {};
    if (live.stage === 'fetching') detail = t('dl.stage.fetching');
    else if (live.stage === 'merging') detail = t('dl.stage.merging');
    else if (live.stage === 'finalizing' || live.stage === 'done') detail = t('dl.stage.finalizing');
    else detail = [info.speed && info.speed !== 'N/A' ? info.speed : '', info.eta && info.eta !== 'N/A' ? t('dl.etaLeft', { eta: info.eta }) : ''].filter(Boolean).join(' · ');
  } else if (item.status === 'completed') {
    current = steps.length;
    if (separate && sep && sep.status !== 'completed') {
      current = sepIndex;
      if (sep.status === 'failed' || sep.status === 'cancelled') {
        failed = true;
        detail = sep.error || t('dl.stage.sepFailed');
      } else if (sep.status === 'processing') {
        pct = Math.round(sep.progress || 0);
        detail = sep.current_step || '';
      } else {
        detail = sep.position ? t('dl.stage.sepWaitingN', { n: sep.position }) : t('dl.stage.sepWaiting');
      }
    } else if (separate && item.separation_error) {
      current = sepIndex;
      failed = true;
      detail = t('dl.stage.sepNotQueued');
    }
  }

  const stepName = (s) => (s === 'separate' ? `${t('dl.stage.separate')} · ${modelLabel(model)}` : t(`dl.stage.${s}`));
  const showBar = live || (current === sepIndex && !failed);

  return (
    <div className="mt-1">
      <div className="flex flex-wrap items-center gap-1 text-[10px]">
        {steps.map((s, i) => {
          const doneStep = i < current;
          const active = i === current;
          return (
            <span key={s} className="flex items-center gap-1">
              {i > 0 && <span className="text-gray-700">›</span>}
              <span className={`flex items-center gap-1 rounded px-1.5 py-0.5 ${doneStep ? 'bg-emerald-500/10 text-emerald-300' : active && failed ? 'bg-red-500/10 text-red-300' : active ? 'bg-primary-500/15 font-bold text-primary-200' : 'text-gray-600'}`}>
                {doneStep && <Check className="h-2.5 w-2.5" />}
                {active && failed && <X className="h-2.5 w-2.5" />}
                {active && !failed && <Loader2 className="h-2.5 w-2.5 animate-spin" />}
                {stepName(s)}
                {active && pct !== null && ` ${pct}%`}
              </span>
            </span>
          );
        })}
      </div>
      {detail && <p className={`mt-0.5 truncate text-[10px] ${failed ? 'text-red-300' : 'text-gray-400'}`} title={detail}>{detail}</p>}
      {showBar && (
        <div className="mt-1 h-1 w-48 overflow-hidden rounded-full bg-dark-700">
          <div className={`h-full bg-gradient-to-r from-primary-500 to-emerald-400 ${pct === null ? 'w-full animate-pulse opacity-50' : ''}`} style={pct === null ? undefined : { width: `${pct}%` }} />
        </div>
      )}
    </div>
  );
}
