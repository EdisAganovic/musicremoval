import React from "react";
import {
  GripVertical,
  PlayCircle,
  Video,
  Music,
  Folder,
  Link,
  AudioLines,
  Sparkles,
  FolderOpen,
  Trash2,
  MoreHorizontal,
  Copy,
  Sliders,
  Download,
  AlertTriangle,
} from "lucide-react";
import { libraryAPI } from "../../api/index.js";
import { getModelDisplayInfo } from "./libraryConstants.js";
import toast from "react-hot-toast";
import { formatBytes } from "./libraryUtils.js";
import { useLanguage } from "../../i18n/LanguageContext";

export const LibraryItemRow = ({
  item,
  isCurrentTrack,
  isPlaying,
  isSelected,
  toggleSelect,
  selectRow,
  items,
  selectedItems,
  setDraggedItem,
  setDragOverFolder,
  handlePlayInBrowser,
  handleContextMenu,
  getFolderInfo,
  openSourceLink,
  onSeparate,
  onAnalyze,
  handleDelete,
  compact,
  processInfo,
  duplicateCount,
  openInStudio,
  openProject,
  onRedownload,
  tags,
}) => {
  const { t } = useLanguage();
  return (
    <tr
      data-task-id={item.task_id}
      draggable={true}
      onDragStart={(e) => {
        const itemsToMove =
          isSelected && selectedItems.length > 1
            ? items.filter((i) => selectedItems.includes(i.task_id))
            : [item];
        setDraggedItem({ items: itemsToMove });
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData(
          "application/json",
          JSON.stringify({
            task_ids: itemsToMove.map((i) => i.task_id),
            file_paths: itemsToMove
              .map((i) => i.result_files?.[0])
              .filter(Boolean),
          })
        );
      }}
      onDragEnd={() => {
        setDraggedItem(null);
        setDragOverFolder(null);
      }}
      aria-selected={isSelected}
      className={`transition-all cursor-pointer group select-none ${
        item.missing ? "opacity-70 " : ""}${
        isCurrentTrack
          ? "bg-emerald-500/10 border-l-2 border-emerald-500"
          : isSelected
          ? "bg-primary-500/20 border-l-2 border-primary-400"
          : "bg-dark-800/40 hover:bg-dark-800/60"
      }`}
      onClick={(e) => selectRow?.(item.task_id, e)}
      onDoubleClick={() => handlePlayInBrowser(item)}
      onContextMenu={(e) => handleContextMenu(e, item)}
    >
      <td className="px-3 py-2" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center space-x-1.5">
          <GripVertical className="w-3.5 h-3.5 text-gray-600 group-hover:text-gray-400 cursor-grab active:cursor-grabbing flex-shrink-0" />
          <input
            type="checkbox"
            checked={isSelected}
            onChange={() => toggleSelect(item.task_id)}
            className="w-4 h-4 rounded border-gray-600 bg-dark-700 text-primary-500 focus:ring-primary-500 cursor-pointer"
          />
        </div>
      </td>
      <td className="px-4 py-2">
        <div className="flex items-center space-x-3">
          <div
            className={`w-9 h-9 rounded-lg flex items-center justify-center flex-shrink-0 cursor-pointer shadow-lg transition-transform hover:scale-105 ${
              isCurrentTrack && isPlaying
                ? "bg-gradient-to-tr from-emerald-500 to-teal-400 shadow-emerald-500/40 ring-2 ring-emerald-400"
                : item.model === "spleeter"
                ? "bg-gradient-to-tr from-primary-600 to-primary-400 shadow-primary-500/20"
                : item.model === "demucs"
                ? "bg-gradient-to-tr from-orange-600 to-orange-400 shadow-orange-500/20"
                : item.model === "both"
                ? "bg-gradient-to-tr from-emerald-600 to-emerald-400 shadow-emerald-500/20"
                : "bg-gradient-to-tr from-amber-700 to-primary-500 shadow-primary-500/20"
            }`}
            onClick={(e) => {
              e.stopPropagation();
              handlePlayInBrowser(item);
            }}
            title={t("lib.row.playInBrowser")}
          >
            {isCurrentTrack && isPlaying ? (
              <span className="flex space-x-0.5 items-end h-4">
                <span className="w-1 bg-white h-3 animate-pulse rounded-full"></span>
                <span
                  className="w-1 bg-white h-4 animate-pulse rounded-full"
                  style={{ animationDelay: "150ms" }}
                ></span>
                <span
                  className="w-1 bg-white h-2 animate-pulse rounded-full"
                  style={{ animationDelay: "300ms" }}
                ></span>
              </span>
            ) : item.metadata?.is_video ? (
              <Video className="w-4 h-4 text-white" />
            ) : (
              <Music className="w-4 h-4 text-white" />
            )}
          </div>
          <div className="flex flex-col min-w-0">
            <span
              className={`text-sm font-medium break-words leading-snug ${
                isCurrentTrack ? "text-emerald-400 font-bold" : "text-white"
              }`}
              style={{ display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}
              title={item.result_files?.[0]?.split(/[\\/]/).pop() || t("lib.row.untitled")}
            >
              {item.result_files?.[0]?.split(/[\\/]/).pop() || t("lib.row.untitled")}
            </span>
            {item.missing && (
              <div className="flex flex-wrap items-center gap-1 mt-1">
                <span className="flex items-center gap-1 rounded-md border border-red-500/30 bg-red-500/10 px-1.5 py-0.5 text-[10px] font-bold text-red-300" title={t("lib.row.missingTitle")}>
                  <AlertTriangle className="w-3 h-3" />
                  {t("lib.row.missingBadge")}
                </span>
                {(item.source_url || item.url) && onRedownload && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onRedownload(item);
                    }}
                    className="flex items-center gap-1 rounded-md border border-primary-400/40 bg-primary-500/15 px-1.5 py-0.5 text-[10px] font-bold text-primary-200 hover:bg-primary-500/30 cursor-pointer"
                    title={t("lib.row.redownloadTitle")}
                  >
                    <Download className="w-3 h-3" />
                    {t("lib.row.redownload")}
                  </button>
                )}
              </div>
            )}
            {(processInfo?.project || duplicateCount > 1) && (
              <div className="flex flex-wrap items-center gap-1 mt-1">
                {processInfo?.project && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      openProject?.(processInfo.project.id);
                    }}
                    className="flex items-center gap-1 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-bold text-emerald-300 hover:bg-emerald-500/20 cursor-pointer"
                    title={t("lib.row.openStudioProjectTitle", { name: processInfo.project.name })}
                  >
                    <Sliders className="w-3 h-3" />
                    {processInfo.project.name} · {processInfo.project.track_count}
                  </button>
                )}
                {duplicateCount > 1 && (
                  <span
                    className="flex items-center gap-1 rounded-md border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-bold text-amber-300"
                    title={t("lib.row.dupTitle")}
                  >
                    <Copy className="w-3 h-3" />
                    ×{duplicateCount}
                  </span>
                )}
              </div>
            )}
            {tags?.length > 0 && (
              <div className="flex flex-wrap items-center gap-1 mt-1">
                {tags.map((t) => (
                  <span key={t} className="rounded-full border border-amber-400/25 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-bold text-amber-300">
                    #{t}
                  </span>
                ))}
              </div>
            )}
            {(() => {
              const { subfolder } = getFolderInfo(item);
              if (subfolder === "(Direct Files)") return null;
              return (
                <div
                  className="flex items-center gap-1 mt-0.5 max-w-full text-[10px] text-amber-300"
                  title={`Located in folder: ${subfolder}`}
                >
                  <Folder className="w-3 h-3 flex-shrink-0" />
                  <span className="truncate">{subfolder}</span>
                </div>
              );
            })()}
            {(() => {
              const modelInfo = getModelDisplayInfo(item);
              if (!modelInfo) return null;
              return (
                <div className="flex items-center gap-1.5 mt-0.5 max-w-full">
                  <span
                    className={`text-[10px] uppercase tracking-wider font-bold ${modelInfo.color}`}
                  >
                    {modelInfo.category}
                  </span>
                  {modelInfo.exact && (
                    <span
                      className="text-[10px] text-gray-300 font-medium bg-dark-700/90 px-1.5 py-0.5 rounded border border-white/10 truncate max-w-[240px]"
                      title={`Exact Model: ${modelInfo.fullModel}`}
                    >
                      {modelInfo.exact}
                    </span>
                  )}
                </div>
              );
            })()}
          </div>
        </div>
      </td>
      <td className="px-3 py-2">
        <span className="text-xs text-gray-400">
          {item.metadata?.duration || "N/A"}
        </span>
      </td>
      {!compact && (
        <td className="px-3 py-2">
          <span className="text-xs text-gray-400 font-mono">{formatBytes(item.size_bytes)}</span>
        </td>
      )}
      {!compact && (
      <td className="px-3 py-2">
        <div className="flex items-center space-x-1 truncate">
          {item.metadata?.resolution && item.metadata.resolution !== "N/A" && (
            <span className="bg-dark-700 px-1.5 py-0.5 rounded text-[10px] text-gray-400">
              {item.metadata.resolution}
            </span>
          )}
          <span className="bg-dark-700 px-1.5 py-0.5 rounded text-[10px] text-gray-400">
            {item.metadata?.audio_codec || "N/A"}
          </span>
        </div>
      </td>
      )}
      <td className="px-3 py-2">
        <div className="flex items-center justify-end space-x-1">
          <button
            type="button"
            className={`p-1.5 rounded transition-all cursor-pointer ${
              isCurrentTrack && isPlaying
                ? "bg-emerald-500 text-dark-950 font-bold shadow-md shadow-emerald-500/30"
                : "bg-primary-600/10 hover:bg-primary-600 text-primary-400 hover:text-white"
            }`}
            onClick={(e) => {
              e.stopPropagation();
              handlePlayInBrowser(item);
            }}
            title={t("lib.row.playInBrowser")}
          >
            <PlayCircle className="w-3.5 h-3.5" />
          </button>
          {compact ? (
            <button
              type="button"
              className="p-1.5 bg-dark-700 hover:bg-dark-600 text-gray-300 hover:text-white rounded transition-all cursor-pointer"
              onClick={(e) => {
                e.stopPropagation();
                handleContextMenu(e, item);
              }}
              title={t("lib.row.moreActions")}
              aria-label={t("lib.row.moreActions")}
            >
              <MoreHorizontal className="w-4 h-4" />
            </button>
          ) : (
            <button
              type="button"
              className="p-1.5 bg-primary-400/10 hover:bg-primary-400/25 text-primary-300 rounded transition-all cursor-pointer"
              onClick={(e) => {
                e.stopPropagation();
                openInStudio?.(item);
              }}
              title={processInfo?.project ? t("lib.row.openStudioProject") : t("lib.row.openInStudio")}
            >
              <Sliders className="w-3.5 h-3.5" />
            </button>
          )}
          {!compact && (item.source_url || item.url) && (
            <button
              type="button"
              className="p-1.5 bg-primary-400/10 hover:bg-primary-400 text-primary-400 hover:text-dark-950 rounded transition-all cursor-pointer"
              onClick={(e) => {
                e.stopPropagation();
                openSourceLink(item);
              }}
              title={t("lib.row.openOriginalLink")}
            >
              <Link className="w-3.5 h-3.5" />
            </button>
          )}
          {!compact && !((
            item.result_files?.[0] ||
            item.source_file ||
            item.file_path ||
            ""
          )
            .toLowerCase()
            .includes("nomusic")) && (
            <button
              type="button"
              className="p-1.5 bg-emerald-600/5 hover:bg-emerald-600/20 text-emerald-400 rounded-lg transition-all border border-emerald-500/20 hover:border-emerald-500/40 cursor-pointer"
              onClick={(e) => {
                e.stopPropagation();
                const targetPath =
                  item.result_files?.[0] || item.source_file || item.file_path;
                if (targetPath) {
                  onSeparate?.(targetPath);
                } else {
                  toast.error(t("lib.row.pathNotFound"));
                }
              }}
              title={t("lib.row.separateVocals")}
            >
              <AudioLines className="w-4 h-4" />
            </button>
          )}
          {!compact && onAnalyze && (
          <button
            type="button"
            className="p-1.5 bg-primary-400/10 hover:bg-primary-400/25 text-primary-400 rounded-lg transition-all border border-primary-400/20 hover:border-primary-400/40 cursor-pointer"
            onClick={(e) => {
              e.stopPropagation();
              const targetPath =
                item.result_files?.[0] || item.source_file || item.file_path;
              if (targetPath) {
                onAnalyze?.(targetPath);
              } else {
                toast.error(t("lib.row.pathNotFound"));
              }
            }}
            title={t("lib.row.analyzeSpeechMusic")}
          >
            <Sparkles className="w-4 h-4" />
          </button>
          )}
          {!compact && (
          <button
            type="button"
            className="p-1.5 bg-dark-700 hover:bg-dark-600 text-gray-400 hover:text-white rounded transition-all cursor-pointer"
            onClick={(e) => {
              e.stopPropagation();
              libraryAPI
                .openFolder(item.result_files?.[0])
                .catch(() => toast.error(t("lib.row.cannotOpenFolder")));
            }}
            title={t("lib.row.folder")}
          >
            <FolderOpen className="w-3.5 h-3.5" />
          </button>
          )}
          <button
            type="button"
            className="p-1.5 bg-red-500/10 hover:bg-red-500 text-red-400 hover:text-white rounded transition-all cursor-pointer"
            onClick={(e) => {
              e.stopPropagation();
              handleDelete(item.task_id, item.result_files?.[0]);
            }}
            title={t("lib.row.delete")}
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </td>
    </tr>
  );
};
