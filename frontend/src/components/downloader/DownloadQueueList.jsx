import React from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  List,
  X,
  Play,
  Pause,
  Loader2,
  CheckCircle,
  AlertCircle,
  Folder,
  AudioLines,
  Trash2,
} from "lucide-react";

export const DownloadQueueList = ({
  queue,
  queueProcessing,
  showQueue,
  setShowQueue,
  autoSeparate,
  setAutoSeparate,
  randomDelay,
  handleToggleRandomDelay,
  handleStopQueue,
  handleStartQueue,
  handleClearQueue,
  handleRemoveFromQueue,
  getQueueFolder,
  onSeparate,
}) => {
  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      className="mt-8"
    >
      <div className="bg-dark-900/80 backdrop-blur-xl rounded-3xl border border-white/10 overflow-hidden shadow-2xl">
        {/* Queue Header */}
        <div className="p-4 border-b border-white/10 flex items-center justify-between">
          <div className="flex items-center space-x-3">
            <div className="p-2 bg-red-600/20 rounded-lg">
              <List className="w-5 h-5 text-red-400" />
            </div>
            <div>
              <h3 className="text-white font-bold">Download Queue</h3>
              <p className="text-xs text-gray-500">
                {queue.length} items {queueProcessing ? "• Processing" : "• Paused"}
              </p>
            </div>
          </div>
          <div className="flex items-center space-x-2">
            <button
              type="button"
              onClick={() => setShowQueue(!showQueue)}
              className="p-2 bg-dark-800 hover:bg-dark-700 text-gray-400 hover:text-white rounded-lg transition-all cursor-pointer"
            >
              <X
                className={`w-4 h-4 transition-transform ${
                  showQueue ? "" : "rotate-45"
                }`}
              />
            </button>
          </div>
        </div>

        <AnimatePresence>
          {showQueue && (
            <motion.div
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: "auto", opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              className="overflow-hidden"
            >
              {/* Queue Controls */}
              <div className="p-4 border-b border-white/10 flex items-center justify-between gap-3 flex-wrap">
                <div className="flex items-center space-x-2">
                  <label className="flex items-center space-x-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={autoSeparate}
                      onChange={(e) => setAutoSeparate(e.target.checked)}
                      className="w-4 h-4 rounded border-gray-600 bg-dark-800 text-emerald-500 focus:ring-emerald-500"
                    />
                    <span className="text-xs text-gray-300 font-medium">
                      Add to Separation Tab after download
                    </span>
                  </label>

                  <label className="flex items-center space-x-2 cursor-pointer ml-4 pl-4 border-l border-white/10">
                    <input
                      type="checkbox"
                      checked={randomDelay}
                      onChange={(e) => handleToggleRandomDelay(e.target.checked)}
                      className="w-4 h-4 rounded border-gray-600 bg-dark-800 text-amber-500 focus:ring-amber-500"
                    />
                    <div className="flex flex-col">
                      <span className="text-xs text-gray-400 font-medium">
                        Random Delay (8-15s)
                      </span>
                      <span className="text-[9px] text-gray-600">
                        Anti-bot protection
                      </span>
                    </div>
                  </label>
                </div>
                <div className="flex items-center space-x-2">
                  {queueProcessing ? (
                    <button
                      type="button"
                      onClick={handleStopQueue}
                      className="px-3 py-1.5 bg-amber-600/20 hover:bg-amber-600/30 text-amber-400 rounded-lg text-xs font-bold transition-all flex items-center space-x-1 cursor-pointer"
                    >
                      <Pause className="w-3 h-3" />
                      <span>Pause</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={handleStartQueue}
                      disabled={
                        queue.filter((i) => i.status === "pending").length === 0
                      }
                      className="px-3 py-1.5 bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-400 disabled:opacity-50 disabled:cursor-not-allowed rounded-lg text-xs font-bold transition-all flex items-center space-x-1 cursor-pointer"
                    >
                      <Play className="w-3 h-3" />
                      <span>Start</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleClearQueue}
                    className="px-3 py-1.5 bg-dark-800 hover:bg-dark-700 text-gray-400 hover:text-white rounded-lg text-xs font-bold transition-all cursor-pointer"
                  >
                    Clear Done
                  </button>
                </div>
              </div>

              {/* Queue Items */}
              <div className="max-h-64 overflow-y-auto">
                {queue.length === 0 ? (
                  <div className="p-8 text-center text-gray-500 text-sm">
                    Queue is empty. Add downloads to get started.
                  </div>
                ) : (
                  <div className="divide-y divide-white/5">
                    {queue.map((item, idx) => (
                      <div
                        key={`queue-item-${item.queue_id || idx}-${idx}`}
                        className="p-3 flex items-center justify-between hover:bg-white/5 transition-colors"
                      >
                        <div className="flex items-center space-x-3 flex-1 min-w-0">
                          <div
                            className={`w-8 h-8 rounded-lg flex items-center justify-center flex-shrink-0 ${
                              item.status === "downloading"
                                ? "bg-red-600/20"
                                : item.status === "completed"
                                ? "bg-emerald-600/20"
                                : item.status === "failed"
                                ? "bg-red-900/20"
                                : item.status === "cancelled"
                                ? "bg-dark-700"
                                : "bg-dark-800"
                            }`}
                          >
                            {item.status === "downloading" ? (
                              <Loader2 className="w-4 h-4 text-red-400 animate-spin" />
                            ) : item.status === "completed" ? (
                              <CheckCircle className="w-4 h-4 text-emerald-400" />
                            ) : item.status === "failed" ? (
                              <AlertCircle className="w-4 h-4 text-red-400" />
                            ) : item.status === "cancelled" ? (
                              <X className="w-4 h-4 text-gray-400" />
                            ) : (
                              <span className="text-xs text-gray-500 font-bold">
                                {idx + 1}
                              </span>
                            )}
                          </div>
                          <div className="flex-1 min-w-0">
                            <p
                              className="text-white text-sm font-medium truncate max-w-[200px] sm:max-w-md"
                              title={item.title || item.url}
                            >
                              {item.title || item.url}
                            </p>
                            <div className="flex items-center space-x-2 text-xs text-gray-500 mt-0.5">
                              <span className="capitalize">
                                {item.format_type}
                              </span>
                              {item.auto_separate && (
                                <span className="px-1.5 py-0.5 bg-emerald-600/20 text-emerald-400 rounded text-[10px] font-bold">
                                  SEND TO SEPARATION
                                </span>
                              )}
                            </div>
                            {getQueueFolder(item) && (
                              <div
                                className="flex items-center gap-1 text-[10px] text-amber-300 mt-0.5 truncate"
                                title={`Saved in folder: ${getQueueFolder(item)}`}
                              >
                                <Folder className="w-3 h-3 flex-shrink-0" />
                                <span className="truncate">
                                  {getQueueFolder(item)}
                                </span>
                              </div>
                            )}
                            {item.status === "downloading" && (
                              <div className="mt-2 h-1.5 bg-dark-800 rounded-full overflow-hidden">
                                <motion.div
                                  initial={{ width: 0 }}
                                  animate={{ width: `${item.progress || 0}%` }}
                                  className="h-full bg-gradient-to-r from-red-600 to-primary-600"
                                />
                              </div>
                            )}
                          </div>
                        </div>
                        <div className="flex items-center space-x-2">
                          {item.status === "completed" &&
                            (item.result_files?.[0] ||
                              item.file_path ||
                              item.filename) && (
                              <button
                                type="button"
                                onClick={() =>
                                  onSeparate?.(
                                    item.result_files?.[0] ||
                                      item.file_path ||
                                      item.filename
                                  )
                                }
                                className="p-1.5 bg-emerald-600/10 hover:bg-emerald-600/30 text-emerald-400 rounded-lg transition-all flex items-center space-x-1 text-xs font-bold cursor-pointer"
                                title="Open in Separation Tab"
                              >
                                <AudioLines className="w-3.5 h-3.5" />
                                <span className="hidden sm:inline">Separate</span>
                              </button>
                            )}
                          <span
                            className={`text-xs font-bold px-2 py-1 rounded ${
                              item.status === "downloading"
                                ? "bg-red-600/20 text-red-400"
                                : item.status === "completed"
                                ? "bg-emerald-600/20 text-emerald-400"
                                : item.status === "failed"
                                ? "bg-red-900/20 text-red-400"
                                : item.status === "cancelled"
                                ? "bg-dark-700 text-gray-400"
                                : "bg-dark-800 text-gray-500"
                            }`}
                          >
                            {item.status === "downloading"
                              ? "DOWNLOADING"
                              : item.status === "completed"
                              ? "DONE"
                              : item.status === "failed"
                              ? "FAILED"
                              : item.status === "cancelled"
                              ? "CANCELLED"
                              : "PENDING"}
                          </span>
                          {item.status === "pending" && (
                            <button
                              type="button"
                              onClick={() => handleRemoveFromQueue(item.queue_id)}
                              className="p-1.5 hover:bg-red-600/20 text-gray-500 hover:text-red-400 rounded transition-all cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </motion.div>
  );
};
