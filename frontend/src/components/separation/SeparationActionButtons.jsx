import React from "react";
import { Loader2, PlayCircle } from "lucide-react";
import { useLanguage } from "../../i18n/LanguageContext";

export const SeparationActionButtons = ({
  processingMode,
  batchFiles,
  handleStartBatchProcessing,
  handleUpload,
  status,
  file,
}) => {
  const { t } = useLanguage();
  return (
    <>
      {/* Start Button - Folder Mode */}
      {processingMode === "folder" && batchFiles.length > 0 && (
        <div className="flex justify-center">
          <button
            type="button"
            onClick={handleStartBatchProcessing}
            disabled={
              status === "processing" || !batchFiles.some((f) => f.selected)
            }
            title={
              status === "processing"
                ? "Processing in progress..."
                : !batchFiles.some((f) => f.selected)
                ? "Select at least one file"
                : "Start batch processing"
            }
            className={`
              relative overflow-hidden px-8 py-3 rounded-full font-bold text-base shadow-2xl transition-all duration-150 transform hover:scale-105 active:scale-95 group cursor-pointer
              ${
                status === "processing" || !batchFiles.some((f) => f.selected)
                  ? "bg-dark-700 text-gray-500 cursor-not-allowed opacity-50 hover:scale-100 active:scale-100"
                  : "bg-gradient-to-r from-primary-600 to-accent-600 text-white shadow-primary-500/25 hover:shadow-primary-500/40"
              }
            `}
          >
            <span className="relative z-10 flex items-center space-x-3 pointer-events-none">
              {status === "processing" ? (
                <Loader2 className="w-5 h-5 animate-spin" />
              ) : (
                <PlayCircle className="w-5 h-5" />
              )}
              <span>
                {status === "processing"
                  ? t("sep.v1.processingInProgress")
                  : t("sep.v1.startBatchFiles", { count: batchFiles.filter((f) => f.selected).length })}
              </span>
            </span>
          </button>
        </div>
      )}

      {/* Start Button - Single File Mode */}
      {processingMode === "single" && (
        <div className="flex justify-center">
          <button
            type="button"
            onClick={handleUpload}
            disabled={
              !file ||
              status === "uploading" ||
              status === "processing" ||
              status === "pending"
            }
            title={
              !file
                ? "Please select a file first"
                : status === "uploading"
                ? "Upload in progress..."
                : status === "processing" || status === "pending"
                ? "Processing in progress..."
                : "Start separation"
            }
            className={`
              relative overflow-hidden px-8 py-3 rounded-full font-bold text-base shadow-2xl transition-all duration-150 transform hover:scale-105 active:scale-95 group cursor-pointer
              ${
                !file ||
                status === "uploading" ||
                status === "processing"
                  ? "bg-dark-700 text-gray-500 cursor-not-allowed opacity-50 hover:scale-100 active:scale-100"
                  : "bg-gradient-to-r from-primary-600 to-accent-600 text-white shadow-primary-500/25 hover:shadow-primary-500/40"
              }
            `}
          >
            <span className="relative z-10 flex items-center space-x-3 pointer-events-none">
              {status === "processing" ||
              status === "pending" ||
              status === "uploading" ? (
                <Loader2 className="w-5 h-5 animate-spin" />
              ) : (
                <PlayCircle className="w-5 h-5" />
              )}
              <span>
                {status === "processing" || status === "pending"
                  ? t("sep.v1.processingInProgress")
                  : t("sep.v1.startSeparation")}
              </span>
            </span>
          </button>
        </div>
      )}
    </>
  );
};
