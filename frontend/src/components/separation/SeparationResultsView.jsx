import React from "react";
import { motion, AnimatePresence } from "framer-motion";
import { CheckCircle, Video, Play, AudioLines, ExternalLink, FolderOpen, Sliders } from "lucide-react";
import axios from "axios";
import toast from "react-hot-toast";
import { useLanguage } from "../../i18n/LanguageContext";

const BACKEND_URL = "http://127.0.0.1:5000";

export const SeparationResultsView = ({
  status,
  processingTime,
  detailedTimings,
  isVideoOutput,
  instrumentalFile,
  resultFiles,
  handlePlayVocalsInBrowser,
  handlePlayInstrumentalInBrowser,
  onSendToStudio,
}) => {
  const { t } = useLanguage();
  return (
    <AnimatePresence>
      {status === "completed" && (
        <motion.div
          initial={{ opacity: 0, scale: 0.9 }}
          animate={{ opacity: 1, scale: 1 }}
          className="bg-emerald-500/10 border border-emerald-500/20 rounded-2xl p-6 text-center space-y-4 backdrop-blur-md"
        >
          <div className="w-12 h-12 bg-emerald-500 rounded-full flex items-center justify-center mx-auto shadow-lg shadow-emerald-500/30">
            <CheckCircle className="w-6 h-6 text-white" />
          </div>
          <div>
            <h4 className="text-xl font-bold text-white">{t("sep.v1.successTitle")}</h4>
            <p className="text-emerald-200/80 text-sm mt-1">
              {t("sep.v1.successDesc")}
            </p>
            {processingTime && (
              <div className="mt-2 space-y-1">
                <div className="text-[10px] uppercase tracking-widest text-emerald-400 font-mono font-bold">
                  {t("sep.v1.totalProcessTime")}{" "}
                  {processingTime < 60
                    ? `${processingTime.toFixed(1)}s`
                    : `${Math.floor(processingTime / 60)}m ${Math.round(processingTime % 60)}s`}
                </div>

                {detailedTimings && (
                  <div className="flex flex-wrap justify-center gap-x-4 gap-y-2 mt-3 px-4 py-3 bg-black/20 rounded-xl border border-white/5">
                    {detailedTimings.extract && (
                      <div className="text-[9px] text-gray-400 font-mono">
                        <span className="text-gray-300 font-bold">1. EXTRACT:</span>{" "}
                        {detailedTimings.extract.toFixed(1)}s
                      </div>
                    )}
                    {detailedTimings.spleeter && (
                      <div className="text-[9px] text-gray-400 font-mono">
                        <span className="text-blue-400 font-bold">2. SPLEETER:</span>{" "}
                        {detailedTimings.spleeter.toFixed(1)}s
                      </div>
                    )}
                    {detailedTimings.demucs && (
                      <div className="text-[9px] text-gray-400 font-mono">
                        <span className="text-orange-400 font-bold">3. DEMUCS:</span>{" "}
                        {detailedTimings.demucs.toFixed(1)}s
                      </div>
                    )}
                    {detailedTimings.mixing && (
                      <div className="text-[9px] text-gray-400 font-mono">
                        <span className="text-emerald-400 font-bold">4. MIX/ALIGN:</span>{" "}
                        {detailedTimings.mixing.toFixed(1)}s
                      </div>
                    )}
                    {detailedTimings.sync && (
                      <div className="text-[9px] text-gray-400 font-mono">
                        <span className="text-purple-400 font-bold">5. SYNC:</span>{" "}
                        {detailedTimings.sync.toFixed(1)}s
                      </div>
                    )}
                    {detailedTimings.output && (
                      <div className="text-[9px] text-gray-400 font-mono">
                        <span className="text-pink-400 font-bold">6. OUTPUT:</span>{" "}
                        {detailedTimings.output.toFixed(1)}s
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
          <div className="flex flex-col items-center space-y-4 pt-2">
            <div className="flex flex-wrap justify-center gap-3">
              {/* Play in Browser (Video / Vocals) */}
              <button
                type="button"
                onClick={handlePlayVocalsInBrowser}
                className="px-6 py-3 bg-gradient-to-r from-emerald-600 to-teal-500 hover:from-emerald-500 hover:to-teal-400 text-dark-950 rounded-xl text-sm sm:text-base font-black transition-all shadow-xl shadow-emerald-500/25 active:scale-95 flex items-center space-x-2.5 group cursor-pointer"
                title={isVideoOutput ? "Play video in browser" : "Play vocal track in browser"}
              >
                {isVideoOutput ? (
                  <Video className="w-5 h-5 group-hover:scale-110 transition-transform" />
                ) : (
                  <Play className="w-5 h-5 fill-current group-hover:scale-110 transition-transform" />
                )}
                <span>{isVideoOutput ? t("sep.v1.playVideoBrowser") : t("sep.v1.playVocalsBrowser")}</span>
              </button>

              {/* Play Instrumental in Browser (if exists) */}
              {instrumentalFile && (
                <button
                  type="button"
                  onClick={handlePlayInstrumentalInBrowser}
                  className="px-6 py-3 bg-primary-400 hover:bg-amber-300 text-dark-950 rounded-xl text-sm sm:text-base font-bold transition-all shadow-xl shadow-primary-500/20 active:scale-95 flex items-center space-x-2.5 group cursor-pointer"
                  title="Play instrumental/karaoke track in browser"
                >
                  <AudioLines className="w-5 h-5 group-hover:scale-110 transition-transform" />
                  <span>{t("sep.v1.playInstrumental")}</span>
                </button>
              )}

              {/* Send to Audio Studio */}
              {onSendToStudio && resultFiles?.[0] && (
                <button
                  type="button"
                  onClick={() => onSendToStudio(resultFiles[0])}
                  className="px-5 py-3 bg-primary-400/15 hover:bg-primary-400/25 text-primary-400 rounded-xl text-sm font-bold transition-all border border-primary-400/30 active:scale-95 flex items-center space-x-2 cursor-pointer"
                  title="Open result in Audio Studio DAW"
                >
                  <Sliders className="w-4 h-4" />
                  <span>{t("sep.v1.sendToStudio")}</span>
                </button>
              )}

              {/* Open in Desktop App */}
              <button
                type="button"
                onClick={async () => {
                  try {
                    await axios.post(`${BACKEND_URL}/api/open-file`, {
                      path: resultFiles[0],
                    });
                  } catch (err) {
                    toast.error(t("sep.v1.cannotOpenDesktop"));
                  }
                }}
                className="px-5 py-3 bg-dark-800 hover:bg-dark-700 text-gray-300 hover:text-white rounded-xl text-sm font-bold transition-all border border-white/10 active:scale-95 flex items-center space-x-2 cursor-pointer"
                title="Open file in external media player"
              >
                <ExternalLink className="w-4 h-4" />
                <span>{t("sep.v1.desktopApp")}</span>
              </button>

              {/* Open Folder */}
              <button
                type="button"
                onClick={async () => {
                  try {
                    await axios.post(`${BACKEND_URL}/api/open-folder`, {
                      path: resultFiles[0],
                    });
                  } catch (err) {
                    toast.error(t("sep.v1.cannotOpenFolder"));
                  }
                }}
                className="px-5 py-3 bg-dark-800 hover:bg-dark-700 text-gray-300 hover:text-white rounded-xl text-sm font-bold transition-all border border-white/10 active:scale-95 flex items-center space-x-2 cursor-pointer"
                title="Open folder containing result files"
              >
                <FolderOpen className="w-4 h-4" />
                <span>{t("sep.v1.folder")}</span>
              </button>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};

export default SeparationResultsView;
