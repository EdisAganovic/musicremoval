import React, { useEffect, useState } from "react";
import { PanelResizeHandle } from "./PanelResizeHandle";
import { Video, Maximize2, Minimize2, Expand } from "lucide-react";
import { BACKEND_URL } from "../../../config";
import { libraryAPI } from "../../../api/index.js";
import { VideoPlaybackNotice } from "../../VideoPlaybackNotice";
import { describeVideoFailure } from "../../../utils/describeVideoFailure";
import { useLanguage } from "../../../i18n/LanguageContext";

export function VideoPlayerPanel({
  videoFile,
  videoRef,
  videoExpanded,
  setVideoExpanded,
  videoWidth,
  videoHeight,
  setVideoWidth,
  isPlayingRef
}) {
  const { t } = useLanguage();
  const [playbackIssue, setPlaybackIssue] = useState(null);
  const fileName = videoFile ? videoFile.split(/[/\\]/).pop() : "";

  useEffect(() => { setPlaybackIssue(null); }, [videoFile]);

  if (!videoFile) return null;

  const goFullscreen = () => {
    const el = videoRef.current;
    if (!el) return;
    if (document.fullscreenElement) document.exitFullscreen?.();
    else (el.requestFullscreen || el.webkitRequestFullscreen)?.call(el);
  };
  const checkPlayback = () => setPlaybackIssue(describeVideoFailure(videoRef.current, fileName));

  return (
    <div
      className={`studio-video-panel relative bg-[#060a14] border-r border-gray-800/90 flex flex-col shrink-0 select-none ${
        videoExpanded ? "" : "w-10 overflow-hidden"
      }`}
      style={{ width: videoExpanded ? `${videoWidth}px` : "40px" }}
    >
      {/* Header */}
      <div className="px-3 py-2 bg-[#090e1c] border-b border-gray-800 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-bold text-gray-300 truncate">
          <Video className="w-3.5 h-3.5 text-blue-400 shrink-0" />
          {videoExpanded && <span className="truncate">{t("st.video.refVideo")}</span>}
        </div>
        {videoExpanded && !playbackIssue && (
          <button
            type="button"
            onClick={goFullscreen}
            className="ml-auto p-1 text-gray-400 hover:text-white rounded hover:bg-white/5 transition"
            title={t("st.video.fullscreenTitle")}
            aria-label={t("st.video.fullscreenAria")}
          >
            <Expand className="w-3.5 h-3.5" />
          </button>
        )}
        <button
          onClick={() => setVideoExpanded(!videoExpanded)}
          className="p-1 text-gray-400 hover:text-white rounded hover:bg-white/5 transition"
          title={videoExpanded ? t("st.video.collapseTitle") : t("st.video.expandTitle")}
        >
          {videoExpanded ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
        </button>
      </div>

      {/* Video Content */}
      {videoExpanded ? (
        <div className="flex-1 min-h-0 overflow-hidden flex flex-col justify-center items-center p-3 bg-black/80">
          {videoFile ? (
            <>
              <video
                ref={videoRef}
                src={`${BACKEND_URL}/api/project/stream-video?file=${encodeURIComponent(videoFile)}`}
                preload="auto"
                muted
                playsInline
                onDoubleClick={goFullscreen}
                onError={checkPlayback}
                onLoadedMetadata={checkPlayback}
                onPlay={() => {
                  if (videoRef.current && !isPlayingRef.current) {
                    videoRef.current.pause();
                  }
                }}
                style={{ height: `${videoHeight}px`, maxHeight: 'calc(100% - 30px)' }}
                className={`w-full min-h-0 object-contain rounded-lg shadow-xl bg-black border border-gray-900 ${playbackIssue ? "hidden" : ""}`}
              />
              <VideoPlaybackNotice
                compact
                message={playbackIssue}
                onOpenExternal={() => libraryAPI.openFile(videoFile).catch(() => {})}
              />
              <div className="mt-2 text-[10px] text-gray-500 font-mono text-center truncate w-full">
                {videoFile.split(/[/\\]/).pop()}
              </div>
            </>
          ) : (
            <div className="text-center py-8 text-gray-600 text-xs font-mono">
              {t("st.video.noVideo")}
            </div>
          )}
        </div>
      ) : (
        <div className="flex-1 flex items-center justify-center cursor-pointer" onClick={() => setVideoExpanded(true)}>
          <span className="text-[10px] font-bold text-gray-500 uppercase tracking-widest rotate-90 whitespace-nowrap">
            {t("st.video.videoSync")}
          </span>
        </div>
      )}

      {/* Resize Handle */}
      {videoExpanded && (
        <PanelResizeHandle label={t("st.video.resizeAria")} value={videoWidth} min={200} max={600} onChange={setVideoWidth} />
      )}
    </div>
  );
}
