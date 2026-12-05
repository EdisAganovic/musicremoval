import React from "react";
import { createPortal } from "react-dom";
import { Play, Link, ExternalLink, Edit3, FolderOpen, AudioLines, Sparkles, Trash2, Copy, Sliders } from "lucide-react";
import { libraryAPI } from "../../api/index.js";
import toast from "react-hot-toast";

export const LibraryContextMenu = ({
  contextMenu,
  setContextMenu,
  handlePlayInBrowser,
  isVideoItem,
  openSourceLink,
  handleRename,
  onSeparate,
  onAnalyze,
  onSendToStudio,
  handleDelete,
}) => {
  if (!contextMenu) return null;

  return createPortal(
    <div
      className="fixed z-50 bg-dark-900 border border-white/10 rounded-lg shadow-2xl py-2 min-w-[200px] backdrop-blur-sm"
      style={{
        top: contextMenu.y,
        left: contextMenu.x,
      }}
      onClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.stopPropagation()}
    >
      <div className="px-3 py-2 border-b border-white/5 mb-1">
        <p className="text-xs text-gray-500 truncate max-w-[200px]">
          {contextMenu.item?.result_files?.[0]?.split(/[\\/]/).pop()}
        </p>
      </div>
      <button
        type="button"
        onClick={() => {
          handlePlayInBrowser(contextMenu.item);
          setContextMenu(null);
        }}
        className="w-full px-3 py-2 text-left text-sm text-emerald-400 hover:bg-emerald-500/10 hover:text-emerald-300 flex items-center gap-2 font-medium cursor-pointer"
      >
        <Play className="w-4 h-4 fill-current" />
        Play in Browser
      </button>
      {isVideoItem(contextMenu.item) &&
        (contextMenu.item?.source_url || contextMenu.item?.url) && (
          <button
            type="button"
            onClick={() => {
              openSourceLink(contextMenu.item);
              setContextMenu(null);
            }}
            className="w-full px-3 py-2 text-left text-sm text-primary-400 hover:bg-primary-400/10 hover:text-amber-300 flex items-center gap-2 cursor-pointer"
          >
            <Link className="w-4 h-4" />
            Open Original Link
          </button>
        )}
      <button
        type="button"
        onClick={() => {
          libraryAPI.openFile(contextMenu.item?.result_files?.[0]).catch(() => {});
          setContextMenu(null);
        }}
        className="w-full px-3 py-2 text-left text-sm text-gray-300 hover:bg-white/5 hover:text-white flex items-center gap-2 cursor-pointer"
      >
        <ExternalLink className="w-4 h-4" />
        Open in Desktop Player
      </button>
      <button
        type="button"
        onClick={() => {
          handleRename(contextMenu.item);
          setContextMenu(null);
        }}
        className="w-full px-3 py-2 text-left text-sm text-gray-300 hover:bg-white/5 hover:text-white flex items-center gap-2 cursor-pointer"
      >
        <Edit3 className="w-4 h-4" />
        Rename
      </button>
      <button
        type="button"
        onClick={() => {
          libraryAPI.openFolder(contextMenu.item?.result_files?.[0]).catch(() => {});
          setContextMenu(null);
        }}
        className="w-full px-3 py-2 text-left text-sm text-gray-300 hover:bg-white/5 hover:text-white flex items-center gap-2 cursor-pointer"
      >
        <FolderOpen className="w-4 h-4" />
        Open Folder
      </button>
      {!((
        contextMenu.item?.result_files?.[0] ||
        contextMenu.item?.source_file ||
        contextMenu.item?.file_path ||
        ""
      )
        .toLowerCase()
        .includes("nomusic")) && (
        <button
          type="button"
          onClick={() => {
            const targetPath =
              contextMenu.item?.result_files?.[0] ||
              contextMenu.item?.source_file ||
              contextMenu.item?.file_path;
            if (targetPath) {
              onSeparate?.(targetPath);
            } else {
              toast.error("File path not found");
            }
            setContextMenu(null);
          }}
          className="w-full px-3 py-2 text-left text-sm text-emerald-400 hover:bg-emerald-600/10 flex items-center gap-2 cursor-pointer"
        >
          <AudioLines className="w-4 h-4" />
          Separate Vocals
        </button>
      )}
      {onAnalyze && (
      <button
        type="button"
        onClick={() => {
          const targetPath =
            contextMenu.item?.result_files?.[0] ||
            contextMenu.item?.source_file ||
            contextMenu.item?.file_path;
          if (targetPath) {
            onAnalyze?.(targetPath);
          } else {
            toast.error("File path not found");
          }
          setContextMenu(null);
        }}
        className="w-full px-3 py-2 text-left text-sm text-primary-400 hover:bg-primary-400/10 flex items-center gap-2 cursor-pointer"
      >
        <Sparkles className="w-4 h-4 text-primary-400" />
        Analyze Speech & Music
      </button>
      )}
      <button
        type="button"
        onClick={() => {
          const targetPath =
            contextMenu.item?.result_files?.[0] ||
            contextMenu.item?.source_file ||
            contextMenu.item?.file_path;
          if (targetPath) {
            onSendToStudio?.(targetPath);
          } else {
            toast.error("File path not found");
          }
          setContextMenu(null);
        }}
        className="w-full px-3 py-2 text-left text-sm text-amber-300 hover:bg-amber-400/10 flex items-center gap-2 cursor-pointer"
      >
        <Sliders className="w-4 h-4 text-amber-300" />
        Send to Audio Studio
      </button>
      {contextMenu.item?.sha512 && (
        <button
          type="button"
          onClick={() => {
            navigator.clipboard.writeText(contextMenu.item.sha512);
            toast.success("SHA-512 hash copied to clipboard!");
            setContextMenu(null);
          }}
          className="w-full px-3 py-2 text-left text-sm text-amber-300 hover:bg-amber-400/10 flex items-center gap-2 cursor-pointer"
          title={contextMenu.item.sha512}
        >
          <Copy className="w-4 h-4" />
          Copy SHA-512 Hash
        </button>
      )}
      <div className="border-t border-white/5 my-1"></div>
      <button
        type="button"
        onClick={() => {
          handleDelete(
            contextMenu.item?.task_id,
            contextMenu.item?.result_files?.[0]
          );
          setContextMenu(null);
        }}
        className="w-full px-3 py-2 text-left text-sm text-red-400 hover:bg-red-600/20 hover:text-red-300 flex items-center gap-2 cursor-pointer"
      >
        <Trash2 className="w-4 h-4" />
        Delete
      </button>
    </div>,
    document.body
  );
};
