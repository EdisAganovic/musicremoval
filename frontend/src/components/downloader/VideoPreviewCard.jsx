import React from "react";
import { motion, AnimatePresence } from "framer-motion";
import { List, Video, CheckCircle, X, Music } from "lucide-react";

export const VideoPreviewCard = ({
  videoInfo,
  isPlaylist,
  playlistVideos,
  selectedPlaylistVideos,
  setSelectedPlaylistVideos,
  format,
  selectedFormatId,
  setSelectedFormatId,
  availableFormats,
  rememberFormat,
  setRememberFormat,
  lastVideoId,
  url,
  subfolder,
  setSubfolder,
}) => {
  if (!videoInfo) return null;

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0, height: 0 }}
        animate={{ opacity: 1, height: "auto" }}
        exit={{ opacity: 0, height: 0 }}
        className="bg-dark-800/50 rounded-2xl border border-white/5 overflow-hidden backdrop-blur-sm"
      >
        {isPlaylist ? (
          /* Playlist View */
          <div className="p-4">
            <div className="flex items-center space-x-3 mb-3">
              <div className="p-2 bg-red-600/20 rounded-lg">
                <List className="w-5 h-5 text-red-400" />
              </div>
              <div>
                <h4 className="text-white font-bold text-lg">
                  {videoInfo.title}
                </h4>
                <p className="text-xs text-gray-500">
                  {playlistVideos.length} videos detected
                </p>
              </div>
            </div>

            {/* Select All / None */}
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center space-x-2 text-xs text-gray-500">
                <input
                  type="checkbox"
                  checked={
                    selectedPlaylistVideos.length === playlistVideos.length
                  }
                  onChange={(e) => {
                    if (e.target.checked) {
                      setSelectedPlaylistVideos(playlistVideos.map((v) => v.id));
                    } else {
                      setSelectedPlaylistVideos([]);
                    }
                  }}
                  className="rounded border-gray-600 bg-dark-700 text-primary-500 focus:ring-primary-500"
                />
                <span>
                  {selectedPlaylistVideos.length} / {playlistVideos.length}{" "}
                  selected
                </span>
              </div>
              <div className="flex items-center space-x-2">
                <button
                  type="button"
                  onClick={() =>
                    setSelectedPlaylistVideos(playlistVideos.map((v) => v.id))
                  }
                  className="px-3 py-1 text-xs font-bold text-gray-400 hover:text-white bg-dark-800 hover:bg-dark-700 rounded cursor-pointer"
                >
                  All
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedPlaylistVideos([])}
                  className="px-3 py-1 text-xs font-bold text-gray-400 hover:text-white bg-dark-800 hover:bg-dark-700 rounded cursor-pointer"
                >
                  None
                </button>
              </div>
            </div>

            {/* Video List */}
            <div className="max-h-64 overflow-y-auto space-y-2 pr-2">
              {playlistVideos.map((video, idx) => (
                <div
                  key={`playlist-video-${video.id || idx}-${idx}`}
                  className={`flex items-center space-x-3 p-2 rounded-lg border ${
                    selectedPlaylistVideos.includes(video.id)
                      ? "bg-primary-600/10 border-primary-500/30"
                      : "bg-dark-900/50 border-white/5"
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={selectedPlaylistVideos.includes(video.id)}
                    onChange={(e) => {
                      if (e.target.checked) {
                        setSelectedPlaylistVideos([
                          ...selectedPlaylistVideos,
                          video.id,
                        ]);
                      } else {
                        setSelectedPlaylistVideos(
                          selectedPlaylistVideos.filter((id) => id !== video.id)
                        );
                      }
                    }}
                    className="rounded border-gray-600 bg-dark-700 text-primary-500 focus:ring-primary-500"
                  />
                  {video.thumbnail ? (
                    <img
                      src={video.thumbnail}
                      alt={video.title}
                      className="w-16 h-12 rounded object-cover flex-shrink-0"
                    />
                  ) : (
                    <div className="w-16 h-12 rounded bg-dark-800 flex items-center justify-center flex-shrink-0">
                      <Video className="w-6 h-6 text-gray-600" />
                    </div>
                  )}
                  <div className="flex-1 min-w-0">
                    <p className="text-white text-sm font-medium truncate">
                      {video.title}
                    </p>
                    <p className="text-xs text-gray-500">
                      {video.duration || "N/A"}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : (
          /* Single Video View */
          <div className="flex p-4 space-x-4">
            <div className="w-32 h-20 bg-dark-900 rounded-lg overflow-hidden flex-shrink-0 border border-white/5">
              {videoInfo.thumbnail ? (
                <img
                  src={videoInfo.thumbnail}
                  alt="Thumbnail"
                  className="w-full h-full object-cover"
                />
              ) : (
                <div className="w-full h-full flex items-center justify-center">
                  <Video className="w-8 h-8 text-gray-600" />
                </div>
              )}
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex items-center space-x-2 mb-1">
                {videoInfo.id && videoInfo.is_youtube && (
                  <span className="text-[10px] font-mono text-primary-400 bg-primary-600/20 px-2 py-0.5 rounded">
                    [{videoInfo.id}]
                  </span>
                )}
                {videoInfo.platform && !videoInfo.is_youtube && (
                  <span className="text-[10px] font-mono text-primary-400 bg-primary-400/15 px-2 py-0.5 rounded capitalize">
                    {videoInfo.platform}
                  </span>
                )}
                <h4 className="text-white font-bold truncate leading-tight flex-1">
                  {videoInfo.title}
                </h4>
              </div>

              {format === "audio" ? (
                <div className="mt-3 rounded-lg border border-emerald-500/20 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
                  Best available audio will be downloaded and converted to MP3.
                </div>
              ) : (
                <div className="mt-3 space-y-2">
                  <label className="text-[10px] uppercase tracking-widest text-gray-500 font-black">
                    Choose Resolution / Quality
                  </label>
                  <select
                    value={selectedFormatId}
                    onChange={(e) => setSelectedFormatId(e.target.value)}
                    className="w-full bg-dark-900 text-white text-xs border border-white/10 rounded-lg px-3 py-2 outline-none focus:border-red-500/50 transition-colors"
                  >
                    {availableFormats.map((f, idx) => (
                      <option
                        key={`format-${f.format_id || idx}-${idx}`}
                        value={f.format_id}
                      >
                        {f.label}{" "}
                        {f.filesize
                          ? `(${(f.filesize / 1024 / 1024).toFixed(1)} MB)`
                          : ""}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {format === "video" && (
                <div className="mt-3 flex items-center space-x-2">
                  <input
                    type="checkbox"
                    id="remember-format"
                    checked={rememberFormat}
                    onChange={(e) => setRememberFormat(e.target.checked)}
                    className="w-4 h-4 rounded border-gray-600 bg-dark-700 text-primary-500 focus:ring-primary-500 focus:ring-2 cursor-pointer"
                  />
                  <label
                    htmlFor="remember-format"
                    className="text-xs font-medium text-gray-300 cursor-pointer select-none"
                    title="Save selected format for this video ID"
                  >
                    Remember format for this video
                  </label>
                  {rememberFormat &&
                    (() => {
                      try {
                        const videoId = url
                          ? new URLSearchParams(new URL(url).search).get("v")
                          : null;
                        return lastVideoId === (videoId || videoInfo?.id);
                      } catch {
                        return false;
                      }
                    })() && <CheckCircle className="w-3 h-3 text-emerald-400" />}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Subfolder input - common for both playlist and single */}
        <div className="px-4 pb-4">
          <div className="bg-dark-900/60 rounded-xl p-3 border border-white/5">
            <label className="text-[10px] uppercase tracking-widest text-gray-500 font-black flex items-center space-x-1 mb-1.5">
              <svg
                className="w-3 h-3"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M3 7v10a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-6l-2-2H5a2 2 0 00-2 2z"
                />
              </svg>
              <span>
                Save to subfolder inside{" "}
                <span className="text-gray-400">download/</span>
              </span>
            </label>
            <div className="flex items-center space-x-2">
              <span className="text-gray-600 text-xs font-mono flex-shrink-0">
                download /
              </span>
              <input
                type="text"
                value={subfolder}
                onChange={(e) => setSubfolder(e.target.value)}
                placeholder="folder-name  (leave blank for no subfolder)"
                className="flex-1 bg-dark-800 text-white text-sm border border-white/10 rounded-lg px-3 py-1.5 outline-none focus:border-primary-400/60 placeholder-gray-600 transition-colors font-mono"
              />
              {subfolder && (
                <button
                  type="button"
                  onClick={() => setSubfolder("")}
                  className="p-1.5 text-gray-500 hover:text-white hover:bg-white/10 rounded-lg transition-all flex-shrink-0 cursor-pointer"
                  title="Clear subfolder (save directly to download/)"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        </div>
      </motion.div>
    </AnimatePresence>
  );
};
