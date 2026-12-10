import { useEffect, useState } from "react";
import { Timer } from "lucide-react";
import { separationAPI } from "../../api/index.js";
import { formatSpan, MODEL_LABELS } from "./separationFormat.js";
import { useLanguage } from "../../i18n/LanguageContext";

// How long each model has taken before, shown for a 1 hour and a 2 hour file.
export const SeparationTimeCards = ({ model, refreshKey }) => {
  const { t } = useLanguage();
  const [stats, setStats] = useState(null);

  useEffect(() => {
    let cancelled = false;
    separationAPI
      .stats()
      .then((res) => !cancelled && setStats(res.data))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [refreshKey]);

  if (!stats || stats.models.length === 0) return null;

  return (
    <section className="rounded-2xl border border-white/10 bg-dark-900/60 p-4 shadow-xl" aria-label={t("sep.timeCardsAria")}>
      <p className="mb-2 flex items-center gap-1.5 text-[10px] font-black uppercase tracking-widest text-gray-500">
        <Timer className="h-3.5 w-3.5" /> {t("sep.timeCardsHeader", { runs: stats.total_runs })}
      </p>
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
        {stats.models.map((m) => (
          <div
            key={m.model}
            className={`rounded-xl border p-3 ${m.model === model ? "border-primary-400/50 bg-primary-500/10" : "border-white/5 bg-dark-800/60"}`}
          >
            <p className="truncate text-xs font-bold text-white">{MODEL_LABELS[m.model] || m.model}</p>
            <dl className="mt-1.5 space-y-0.5 text-[11px]">
              <div className="flex justify-between text-gray-400">
                <dt>{t("sep.oneHourFile")}</dt>
                <dd className="font-mono font-bold text-gray-100">{formatSpan(m.one_hour)}</dd>
              </div>
              <div className="flex justify-between text-gray-400">
                <dt>{t("sep.twoHourFile")}</dt>
                <dd className="font-mono font-bold text-gray-100">{formatSpan(m.two_hours)}</dd>
              </div>
            </dl>
            <p className="mt-1.5 text-[10px] text-gray-600">{t("sep.runsCount", { count: m.runs, plural: m.runs !== 1 ? "s" : "" })}</p>
          </div>
        ))}
      </div>
    </section>
  );
};
