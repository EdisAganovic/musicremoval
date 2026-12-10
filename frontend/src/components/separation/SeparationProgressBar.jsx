import React from "react";
import { motion, AnimatePresence } from "framer-motion";
import { CheckCircle } from "lucide-react";
import { useLanguage } from "../../i18n/LanguageContext";

export const SeparationProgressBar = ({
  status,
  currentStep,
  progress,
  handleCancelQueue
}) => {
  const { t } = useLanguage();
  return (
    <AnimatePresence>
      {(status === "uploading" ||
        status === "processing" ||
        status === "pending" ||
        status === "completed") && (
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 20 }}
          className="bg-dark-900/50 backdrop-blur rounded-2xl p-6 border border-white/5 space-y-4 shadow-xl"
        >
          <div className="flex justify-between items-end">
            <div className="flex flex-col">
              <span className="text-xs uppercase tracking-wider text-gray-500 font-bold mb-1">
                {t("sep.v1.status")}
              </span>
              <span className="text-gray-200 font-medium flex items-center space-x-2">
                {status === "completed" ? (
                  <span className="text-emerald-400 flex items-center">
                    <CheckCircle className="w-4 h-4 mr-1" /> {t("sep.v1.finished")}
                  </span>
                ) : (
                  <div className="flex flex-col gap-1.5">
                    <span className="animate-pulse text-primary-400 font-semibold text-sm">
                      {currentStep || t("sep.v1.initializing")}
                    </span>
                    {(status === "pending" || status === "processing" || status === "uploading") && (
                      <button
                        type="button"
                        onClick={handleCancelQueue}
                        className="px-2 py-0.5 text-[11px] font-bold text-red-400 hover:text-white bg-red-500/10 hover:bg-red-500/30 border border-red-500/20 rounded-md transition-colors self-start"
                      >
                        {t("sep.v1.cancelClear")}
                      </button>
                    )}
                  </div>
                )}
              </span>
            </div>
            <span className="text-3xl font-black text-transparent bg-clip-text bg-gradient-to-br from-white to-gray-500">
              {Math.round(progress)}%
            </span>
          </div>

          {/* Custom Progress Bar */}
          <div className="h-4 bg-dark-700/50 rounded-full overflow-hidden p-1 border border-white/5 backdrop-blur-sm">
            <motion.div
              initial={{ width: 0 }}
              animate={{ width: `${progress}%` }}
              transition={{ type: "spring", stiffness: 50, damping: 20 }}
              className={`h-full rounded-full relative overflow-hidden transition-colors duration-500 ${
                status === "completed"
                  ? "bg-emerald-500"
                  : "bg-gradient-to-r from-primary-500 to-accent-500"
              }`}
            >
              <div
                className="absolute inset-0 bg-white/20 animate-[shimmer_2s_infinite]"
                style={{
                  backgroundImage:
                    "linear-gradient(90deg, transparent, rgba(255,255,255,0.2), transparent)",
                }}
              />
            </motion.div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
