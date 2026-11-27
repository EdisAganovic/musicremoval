import React from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Download, X, Loader2 } from "lucide-react";

export const ActiveDownloadsList = ({
  taskId,
  downloadingTitle,
  progress,
  currentStep,
  downloadInfo,
  handleCancelDownload,
  activeDownloads,
  handleCancelAll,
}) => {
  const otherDownloads = activeDownloads.filter((d) => d.task_id !== taskId);

  return (
    <>
      {/* Current Download Progress Card */}
      <AnimatePresence>
        {taskId && (
          <motion.div
            initial={{ opacity: 0, y: -20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -20 }}
            className="bg-gradient-to-r from-red-900/20 to-primary-900/20 border border-red-500/20 rounded-2xl overflow-hidden backdrop-blur-sm"
          >
            <div className="p-4 border-b border-red-500/10 flex items-center justify-between">
              <div className="flex items-center space-x-3">
                <div className="p-2 bg-red-600/20 rounded-lg">
                  <Download className="w-5 h-5 text-red-400" />
                </div>
                <div>
                  <h3 className="text-white font-bold leading-tight">
                    {downloadingTitle || "Downloading..."}
                  </h3>
                </div>
              </div>
              <button
                type="button"
                onClick={() => handleCancelDownload()}
                className="p-2 hover:bg-red-500/20 text-gray-500 hover:text-red-400 rounded transition-all cursor-pointer"
                title="Cancel download"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-4">
              {/* Progress Bar */}
              <div className="h-3 bg-dark-800 rounded-full overflow-hidden border border-white/5 mb-3">
                <motion.div
                  initial={{ width: 0 }}
                  animate={{ width: `${progress}%` }}
                  className="h-full bg-gradient-to-r from-red-600 to-primary-600 rounded-full"
                />
              </div>

              {/* Progress Info */}
              <div className="flex items-center justify-between mb-2">
                <span className="text-3xl font-black text-transparent bg-clip-text bg-gradient-to-br from-white to-gray-400">
                  {Math.round(progress)}%
                </span>
                <div className="flex flex-col items-end max-w-[60%]">
                  <span className="text-sm text-gray-400 truncate w-full text-right">
                    {currentStep || "Preparing download..."}
                  </span>
                  {downloadInfo?.filename && (
                    <span
                      className="text-[10px] text-gray-500 font-mono truncate w-full text-right mt-1"
                      title={downloadInfo.filename}
                    >
                      {downloadInfo.playlist_index &&
                        downloadInfo.playlist_count && (
                          <strong className="text-primary-400 mr-1 px-1.5 py-0.5 bg-primary-500/10 rounded">
                            {downloadInfo.playlist_index}/
                            {downloadInfo.playlist_count}
                          </strong>
                        )}
                      {downloadInfo.filename}
                    </span>
                  )}
                </div>
              </div>

              {/* Download Stats */}
              {(downloadInfo.speed || downloadInfo.eta) && (
                <div className="flex items-center justify-between mt-3 pt-3 border-t border-white/5">
                  <div className="flex items-center space-x-4">
                    {downloadInfo.speed && downloadInfo.speed !== "N/A" && (
                      <div className="flex items-center space-x-1">
                        <span className="text-[10px] text-gray-500 font-bold uppercase tracking-tighter">
                          SPD:
                        </span>
                        <span className="text-xs text-gray-300 font-mono">
                          {downloadInfo.speed}
                        </span>
                      </div>
                    )}
                    {downloadInfo.eta && downloadInfo.eta !== "N/A" && (
                      <div className="flex items-center space-x-1">
                        <span className="text-[10px] text-gray-500 font-bold uppercase tracking-tighter">
                          ETA:
                        </span>
                        <span className="text-xs text-gray-300 font-mono">
                          {downloadInfo.eta}
                        </span>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Active Downloads Panel */}
      <AnimatePresence>
        {otherDownloads.length > 0 && (
          <motion.div
            initial={{ opacity: 0, y: -20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -20 }}
            className="bg-gradient-to-r from-red-900/20 to-primary-900/20 border border-red-500/20 rounded-2xl overflow-hidden backdrop-blur-sm"
          >
            <div className="p-4 border-b border-red-500/10 flex items-center justify-between">
              <div className="flex items-center space-x-3">
                <div className="p-2 bg-red-600/20 rounded-lg">
                  <Download className="w-5 h-5 text-red-400" />
                </div>
                <div>
                  <h3 className="text-white font-bold">Active Downloads</h3>
                  <p className="text-xs text-gray-500">
                    {otherDownloads.length} download
                    {otherDownloads.length !== 1 ? "s" : ""} in progress
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleCancelAll}
                className="px-3 py-1.5 text-xs font-bold text-red-400 bg-red-500/10 hover:bg-red-500/20 rounded-lg transition-all flex items-center space-x-1 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
                <span>Cancel All</span>
              </button>
            </div>
            <div className="divide-y divide-red-500/5">
              {otherDownloads.map((download, idx) => (
                <div
                  key={`active-dl-${download.task_id || idx}-${idx}`}
                  className="p-4"
                >
                  <div className="flex items-center justify-between mb-2">
                    <div className="flex items-center space-x-3 flex-1 min-w-0">
                      <Loader2 className="w-4 h-4 text-red-400 animate-spin flex-shrink-0" />
                      <div className="flex-1 min-w-0">
                        <p className="text-white text-sm font-medium truncate flex items-center">
                          {download.download_info?.playlist_index &&
                            download.download_info?.playlist_count && (
                              <strong className="text-primary-400 mr-2 text-[10px] px-1.5 py-0.5 bg-primary-500/10 rounded tracking-widest flex-shrink-0">
                                {download.download_info.playlist_index}/
                                {download.download_info.playlist_count}
                              </strong>
                            )}
                          <span className="truncate">
                            {download.download_info?.filename ||
                              download.current_step
                                ?.replace("File:", "")
                                .split("|")[0]
                                ?.trim() ||
                              "Process in progress..."}
                          </span>
                        </p>
                        <p className="text-xs text-gray-500 truncate">
                          {download.url || "Background Task"}
                        </p>
                      </div>
                    </div>
                    <div className="text-right ml-4 flex-shrink-0 flex items-center space-x-3">
                      <span className="text-2xl font-black text-transparent bg-clip-text bg-gradient-to-br from-white to-gray-400">
                        {Math.round(download.progress)}%
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          handleCancelDownload(download.task_id);
                        }}
                        className="p-1 hover:bg-red-500/20 text-gray-500 hover:text-red-400 rounded transition-all cursor-pointer"
                        title="Cancel download"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  {/* Progress Bar */}
                  <div className="h-2 bg-dark-800 rounded-full overflow-hidden p-0.5 border border-white/5">
                    <motion.div
                      initial={{ width: 0 }}
                      animate={{ width: `${download.progress}%` }}
                      className="h-full bg-gradient-to-r from-red-600 to-primary-600 rounded-full"
                    />
                  </div>

                  {/* Download Stats */}
                  <div className="flex items-center justify-between mt-2 text-[10px] text-gray-500">
                    <div className="flex items-center space-x-4">
                      {download.download_info?.speed && (
                        <span className="flex items-center space-x-1">
                          <span className="text-gray-600 font-bold uppercase tracking-tighter">
                            SPD:
                          </span>
                          <span className="text-gray-300 font-mono">
                            {download.download_info.speed}
                          </span>
                        </span>
                      )}
                      {download.download_info?.eta && (
                        <span className="flex items-center space-x-1">
                          <span className="text-gray-600 font-bold uppercase tracking-tighter">
                            ETA:
                          </span>
                          <span className="text-gray-300 font-mono">
                            {download.download_info.eta}
                          </span>
                        </span>
                      )}
                    </div>
                    <span className="text-gray-600 font-medium truncate max-w-[50%]">
                      {download.current_step}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
};
