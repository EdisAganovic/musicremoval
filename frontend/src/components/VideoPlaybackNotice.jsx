import React from "react";
import { AlertTriangle, ExternalLink } from "lucide-react";
import { useLanguage } from "../i18n/LanguageContext";

export function VideoPlaybackNotice({ message, onOpenExternal, compact = false }) {
  const { t } = useLanguage();
  if (!message) return null;
  return (
    <div
      role="alert"
      className={`flex flex-col items-center justify-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 text-center text-amber-100 ${
        compact ? "p-3 text-[11px]" : "p-6 text-sm"
      }`}
    >
      <AlertTriangle className={compact ? "h-4 w-4 text-amber-400" : "h-6 w-6 text-amber-400"} aria-hidden="true" />
      <p className="font-semibold">{t("videoNotice.cantShow")}</p>
      <p className="max-w-md text-amber-100/80">{message}</p>
      {compact && <p className="text-amber-100/60">{t("videoNotice.audioStillWorks")}</p>}
      {onOpenExternal && (
        <button
          type="button"
          onClick={onOpenExternal}
          className="mt-1 inline-flex items-center gap-1.5 rounded-lg bg-amber-500/20 px-3 py-1.5 text-xs font-semibold text-amber-100 transition hover:bg-amber-500/30"
        >
          <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
          {t("videoNotice.openDesktop")}
        </button>
      )}
    </div>
  );
}
