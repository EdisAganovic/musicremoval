import React from "react";
import { motion, AnimatePresence } from "framer-motion";
import { UploadCloud, PlayCircle, RefreshCw, CheckCircle } from "lucide-react";
import { useLanguage } from "../../i18n/LanguageContext";

export const SeparationDropZone = ({
  processingMode,
  dragging,
  file,
  libraryFilePath,
  metadata,
  status,
  fileInputRef,
  handleDragOver,
  handleDragLeave,
  handleDrop,
  handleFileChange,
  handleReset,
}) => {
  const { t } = useLanguage();
  if (processingMode !== "single") return null;

  return (
    <motion.div
      whileHover={{ scale: 1.01 }}
      whileTap={{ scale: 0.99 }}
      className={`relative group rounded-2xl border-2 border-dashed p-6 transition-all duration-300 cursor-pointer overflow-hidden
        ${
          dragging
            ? "border-primary-500 bg-primary-500/10"
            : "border-white/10 hover:border-primary-400/50 hover:bg-white/5"
        } ${file ? "bg-gradient-to-br from-dark-800 to-dark-900 border-primary-500/30" : ""}`}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      onClick={() => !status && fileInputRef?.current?.click()}
    >
      <input
        type="file"
        ref={fileInputRef}
        className="hidden"
        onChange={handleFileChange}
        accept="audio/*,video/*"
      />

      <div className="flex flex-col items-center justify-center text-center relative z-10">
        <AnimatePresence mode="wait">
          {file ? (
            <motion.div
              key="file-selected"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              className="space-y-4"
            >
              <div className="w-14 h-14 rounded-2xl bg-gradient-to-tr from-primary-500 to-accent-500 flex items-center justify-center shadow-lg shadow-primary-500/30 mx-auto transform group-hover:rotate-3 transition-transform duration-300">
                <PlayCircle className="w-7 h-7 text-white" />
              </div>
              <div>
                <h3
                  className="text-lg font-bold text-white tracking-tight truncate max-w-[250px] sm:max-w-md mx-auto"
                  title={file.name}
                >
                  {file.name}
                </h3>
                {libraryFilePath ? (
                  <p className="text-sm text-emerald-400 font-mono mt-1 flex items-center justify-center gap-2">
                    <CheckCircle className="w-3 h-3" />
                    {t("sep.v1.fromLibraryReady")}
                    {metadata?.duration && (
                      <span className="ml-2 px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 font-bold border border-emerald-500/30">
                        ⏱️{" "}
                        {metadata.duration_minutes
                          ? `${metadata.duration_minutes} min`
                          : metadata.duration}{" "}
                        ({metadata.duration})
                      </span>
                    )}
                  </p>
                ) : (
                  <p className="text-sm text-primary-400 font-mono mt-1 flex items-center justify-center gap-2">
                    <span>{(file.size / (1024 * 1024)).toFixed(2)} MB</span>
                    {metadata?.duration && (
                      <span className="px-2 py-0.5 rounded bg-primary-500/20 text-primary-300 font-bold border border-primary-500/30">
                        ⏱️{" "}
                        {metadata.duration_minutes
                          ? `${metadata.duration_minutes} min`
                          : metadata.duration}{" "}
                        ({metadata.duration})
                      </span>
                    )}
                  </p>
                )}
              </div>
              {status !== "uploading" && status !== "processing" && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleReset();
                  }}
                  className="flex items-center justify-center mx-auto space-x-2 px-4 py-2 mt-4 text-xs font-bold text-white bg-dark-700 hover:bg-dark-600 border border-white/10 hover:border-white/20 rounded-xl transition-all shadow-lg group"
                >
                  <RefreshCw className="w-4 h-4 text-primary-400 group-hover:rotate-180 transition-transform duration-500" />
                  <span className="tracking-wide">{t("sep.v1.selectNewFile")}</span>
                </button>
              )}
            </motion.div>
          ) : (
            <motion.div
              key="upload-prompt"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
            >
              <div className="w-12 h-12 rounded-full bg-white/5 border border-white/10 flex items-center justify-center mb-3 mx-auto group-hover:bg-primary-500/20 group-hover:border-primary-500/50 transition-colors duration-300">
                <UploadCloud className="w-6 h-6 text-gray-400 group-hover:text-primary-400 transition-colors" />
              </div>
              <h3 className="text-base font-semibold text-gray-200 group-hover:text-white transition-colors">
                {t("sep.v1.clickOrDrag")}
              </h3>
              <p className="text-gray-500 text-sm mt-2 max-w-xs mx-auto">
                {t("sep.v1.supportsFormats")}
              </p>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Background Glow Effect */}
      <div
        className={`absolute inset-0 bg-primary-500/5 rounded-2xl transition-opacity duration-500 pointer-events-none ${
          dragging ? "opacity-100" : "opacity-0"
        }`}
      />
    </motion.div>
  );
};

export default SeparationDropZone;
