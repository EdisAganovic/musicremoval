import React from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Download, CheckCircle, Play, AudioLines, X } from "lucide-react";
import { BACKEND_URL } from "../../config.js";

export const PlaylistConfirmModal = ({
  isActive,
  showPlaylistConfirm,
  playlistConfirmData,
  setShowPlaylistConfirm,
  handleConfirmPlaylistDownload,
}) => {
  return (
    <AnimatePresence>
      {isActive && showPlaylistConfirm && playlistConfirmData && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm"
          onClick={() => setShowPlaylistConfirm(false)}
        >
          <motion.div
            initial={{ scale: 0.9, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={{ scale: 0.9, opacity: 0 }}
            onClick={(e) => e.stopPropagation()}
            className="bg-dark-900 border border-white/10 rounded-2xl p-6 max-w-md w-full shadow-2xl"
          >
            <div className="flex items-center space-x-3 mb-4">
              <div className="p-3 bg-red-600/20 rounded-full">
                <Download className="w-6 h-6 text-red-400" />
              </div>
              <h3 className="text-xl font-bold text-white">
                Confirm Playlist Download
              </h3>
            </div>

            <p className="text-gray-300 mb-6">
              Are you sure you want to download{" "}
              <strong className="text-white font-bold">
                {playlistConfirmData.videoCount}
              </strong>{" "}
              video{playlistConfirmData.videoCount !== 1 ? "s" : ""}
              {playlistConfirmData.videoCount < playlistConfirmData.totalCount
                ? ` (out of ${playlistConfirmData.totalCount} total)`
                : ""}{" "}
              to your queue?
            </p>

            <div className="bg-dark-800/50 rounded-lg p-4 mb-6">
              <p className="text-xs text-gray-400 mb-2">
                This will add all selected videos to the download queue.
              </p>
              <p className="text-xs text-gray-500">
                Processing may take a while depending on the number of videos.
              </p>
            </div>

            <div className="flex gap-3">
              <button
                type="button"
                onClick={() => setShowPlaylistConfirm(false)}
                className="flex-1 px-4 py-3 bg-dark-800 hover:bg-dark-700 text-gray-300 hover:text-white rounded-xl font-bold transition-all border border-white/10 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmPlaylistDownload}
                className="flex-1 px-4 py-3 bg-gradient-to-r from-red-600 to-red-500 hover:from-red-500 hover:to-red-400 text-white rounded-xl font-bold transition-all shadow-lg shadow-red-600/30 cursor-pointer"
              >
                Download {playlistConfirmData.videoCount} Video
                {playlistConfirmData.videoCount !== 1 ? "s" : ""}
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};

export const DownloadStatusFeedback = ({
  status,
  downloadingTitle,
  lastCompletedFile,
  playTrack,
  onSeparate,
  setStatus,
}) => {
  return (
    <AnimatePresence>
      {status === "completed" && (
        <motion.div
          initial={{ opacity: 0, scale: 0.95 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.95 }}
          className="bg-emerald-500/15 text-emerald-300 p-4 sm:p-5 rounded-2xl flex flex-col sm:flex-row items-center justify-between gap-4 backdrop-blur-xl border border-emerald-500/30 shadow-2xl shadow-emerald-500/10"
        >
          <div className="flex items-center space-x-3 w-full sm:w-auto">
            <div className="p-2 bg-emerald-500/20 rounded-xl">
              <CheckCircle className="w-6 h-6 text-emerald-400" />
            </div>
            <div className="min-w-0 flex-1">
              <h4 className="font-bold text-white text-base">
                Download Completed!
              </h4>
              <p className="text-xs text-emerald-400/80 truncate max-w-xs sm:max-w-md">
                {downloadingTitle || "Saved to downloads folder"}
              </p>
            </div>
          </div>

          <div className="flex items-center space-x-2 w-full sm:w-auto justify-end flex-wrap gap-2">
            {lastCompletedFile && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    const fn = lastCompletedFile.split(/[\\/]/).pop();
                    playTrack({
                      url: `${BACKEND_URL}/api/media/stream?path=${encodeURIComponent(
                        lastCompletedFile
                      )}`,
                      title: fn,
                      path: lastCompletedFile,
                      type: "audio",
                      badge: "DOWNLOAD",
                    });
                  }}
                  className="px-3.5 py-2 bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 rounded-xl text-xs font-bold transition-all border border-emerald-500/30 flex items-center space-x-1.5 cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5 fill-current" />
                  <span>Play in Browser</span>
                </button>

                <button
                  type="button"
                  onClick={() => onSeparate?.(lastCompletedFile)}
                  className="px-4 py-2 bg-gradient-to-r from-emerald-500 to-teal-400 hover:from-emerald-400 hover:to-teal-300 text-dark-950 rounded-xl text-xs font-black transition-all shadow-lg shadow-emerald-500/20 flex items-center space-x-1.5 active:scale-95 cursor-pointer"
                >
                  <AudioLines className="w-4 h-4" />
                  <span>Open in Separation Tab</span>
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => setStatus(null)}
              className="p-2 hover:bg-white/10 text-gray-400 hover:text-white rounded-lg transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
