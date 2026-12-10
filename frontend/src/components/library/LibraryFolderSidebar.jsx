import React from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  Folder,
  FolderPlus,
  PanelLeftClose,
  Layers,
  Download,
  ChevronDown,
  ChevronRight,
  Music2,
} from "lucide-react";
import { useLanguage } from "../../i18n/LanguageContext";

export const LibraryFolderSidebar = ({
  sidebarOpen,
  setSidebarOpen,
  setShowNewFolderModal,
  selectedFolder,
  setSelectedFolder,
  handleDragOverFolder,
  handleDragLeaveFolder,
  handleDropOnFolder,
  dragOverFolder,
  folderTree,
  expandedFolders,
  toggleFolderExpand,
}) => {
  const { t } = useLanguage();
  return (
    <AnimatePresence initial={false}>
      {sidebarOpen && (
        <motion.aside
          initial={{ width: 0, opacity: 0 }}
          animate={{ width: 280, opacity: 1 }}
          exit={{ width: 0, opacity: 0 }}
          transition={{ duration: 0.2 }}
          className="sticky top-0 self-start flex-shrink-0 z-10"
        >
          <div className="bg-dark-900/90 backdrop-blur-xl border border-white/10 rounded-xl p-3 space-y-3 shadow-xl max-h-[calc(100vh-8.5rem)] overflow-y-auto overflow-x-hidden">
            {/* Sidebar Header */}
            <div className="flex items-center justify-between px-2 pb-2 border-b border-white/5">
              <div className="flex items-center space-x-2">
                <Folder className="w-4 h-4 text-primary-400" />
                <span className="text-xs font-bold uppercase tracking-wider text-gray-300">
                  {t("lib.sidebar.folders")}
                </span>
              </div>
              <div className="flex items-center space-x-1">
                <button
                  type="button"
                  onClick={() => setShowNewFolderModal(true)}
                  className="p-1 text-gray-400 hover:text-amber-400 hover:bg-white/5 rounded-lg transition-colors cursor-pointer"
                  title={t("lib.sidebar.createFolderTitle")}
                >
                  <FolderPlus className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setSidebarOpen(false)}
                  className="p-1 text-gray-400 hover:text-white hover:bg-white/5 rounded-lg transition-colors cursor-pointer"
                  title={t("lib.sidebar.collapseTitle")}
                >
                  <PanelLeftClose className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Folder List */}
            <div className="space-y-1 max-h-[70vh] overflow-y-auto pr-1">
              {/* All Files */}
              <button
                type="button"
                onClick={() =>
                  setSelectedFolder({ category: "all", subfolder: null })
                }
                onDragOver={(e) => handleDragOverFolder("all", null, e)}
                onDragLeave={handleDragLeaveFolder}
                onDrop={(e) => handleDropOnFolder("all", null, e)}
                className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs font-semibold transition-all cursor-pointer ${
                  dragOverFolder === "all:root"
                    ? "bg-primary-500/30 border-2 border-primary-400 ring-2 ring-primary-500/40 text-white scale-[1.02]"
                    : selectedFolder.category === "all"
                    ? "bg-gradient-to-r from-primary-600/30 to-primary-500/20 text-white border border-primary-500/40 shadow-sm"
                    : "text-gray-400 hover:text-white hover:bg-white/5 border border-transparent"
                }`}
              >
                <div className="flex items-center space-x-2">
                  <Layers className="w-4 h-4 text-primary-400" />
                  <span>{t("lib.sidebar.allFiles")}</span>
                </div>
                <span className="px-1.5 py-0.5 rounded-md text-[10px] font-bold bg-dark-800 text-gray-400 border border-white/5">
                  {folderTree.all}
                </span>
              </button>

              {/* Download Folder Section */}
              <div className="pt-2">
                <div
                  onClick={() =>
                    setSelectedFolder({ category: "download", subfolder: null })
                  }
                  onDragOver={(e) => handleDragOverFolder("download", null, e)}
                  onDragLeave={handleDragLeaveFolder}
                  onDrop={(e) => handleDropOnFolder("download", null, e)}
                  className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs font-semibold cursor-pointer transition-all ${
                    dragOverFolder === "download:root"
                      ? "bg-red-500/30 border-2 border-red-400 ring-2 ring-red-500/40 text-white scale-[1.02]"
                      : selectedFolder.category === "download" &&
                        selectedFolder.subfolder === null
                      ? "bg-red-600/20 text-red-300 border border-red-500/40 shadow-sm"
                      : "text-gray-300 hover:text-white hover:bg-white/5 border border-transparent"
                  }`}
                >
                  <div className="flex items-center space-x-2">
                    <button
                      type="button"
                      onClick={(e) => toggleFolderExpand("download", e)}
                      className="p-0.5 text-gray-500 hover:text-white transition-colors cursor-pointer"
                    >
                      {expandedFolders.download ? (
                        <ChevronDown className="w-3.5 h-3.5" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5" />
                      )}
                    </button>
                    <Download className="w-4 h-4 text-red-400" />
                    <span className="font-bold">Download</span>
                  </div>
                  <span className="px-1.5 py-0.5 rounded-md text-[10px] font-bold bg-red-950/40 text-red-400 border border-red-500/20">
                    {folderTree.download.total}
                  </span>
                </div>

                {/* Download Subfolders */}
                {expandedFolders.download && (
                  <div className="pl-6 pr-1 py-1 space-y-0.5">
                    {folderTree.download.subfolders.map(([subName, count]) => {
                      const isSelected =
                        selectedFolder.category === "download" &&
                        selectedFolder.subfolder === subName;
                      const isDragOver =
                        dragOverFolder === `download:${subName}`;
                      return (
                        <button
                          type="button"
                          key={`dl-sub-${subName}`}
                          onClick={() =>
                            setSelectedFolder({
                              category: "download",
                              subfolder: subName,
                            })
                          }
                          onDragOver={(e) =>
                            handleDragOverFolder("download", subName, e)
                          }
                          onDragLeave={handleDragLeaveFolder}
                          onDrop={(e) =>
                            handleDropOnFolder("download", subName, e)
                          }
                          className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs transition-all text-left cursor-pointer ${
                            isDragOver
                              ? "bg-amber-500/30 border-2 border-amber-400 ring-2 ring-amber-500/40 text-white font-bold scale-[1.02]"
                              : isSelected
                              ? "bg-red-500/20 text-white font-bold border border-red-500/30"
                              : "text-gray-400 hover:text-gray-200 hover:bg-white/5 border border-transparent"
                          }`}
                          title={subName}
                        >
                          <div className="flex items-center space-x-2 truncate">
                            <Folder
                              className={`w-3.5 h-3.5 flex-shrink-0 ${
                                isDragOver
                                  ? "text-amber-300"
                                  : isSelected
                                  ? "text-red-400"
                                  : "text-gray-500"
                              }`}
                            />
                            <span className="truncate">{subName}</span>
                          </div>
                          <span className="text-[10px] text-gray-500 font-mono flex-shrink-0 ml-1">
                            {count}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* NoMusic Folder Section */}
              <div className="pt-2">
                <div
                  onClick={() =>
                    setSelectedFolder({ category: "nomusic", subfolder: null })
                  }
                  onDragOver={(e) => handleDragOverFolder("nomusic", null, e)}
                  onDragLeave={handleDragLeaveFolder}
                  onDrop={(e) => handleDropOnFolder("nomusic", null, e)}
                  className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs font-semibold cursor-pointer transition-all ${
                    dragOverFolder === "nomusic:root"
                      ? "bg-emerald-500/30 border-2 border-emerald-400 ring-2 ring-emerald-500/40 text-white scale-[1.02]"
                      : selectedFolder.category === "nomusic" &&
                        selectedFolder.subfolder === null
                      ? "bg-emerald-600/20 text-emerald-300 border border-emerald-500/40 shadow-sm"
                      : "text-gray-300 hover:text-white hover:bg-white/5 border border-transparent"
                  }`}
                >
                  <div className="flex items-center space-x-2">
                    <button
                      type="button"
                      onClick={(e) => toggleFolderExpand("nomusic", e)}
                      className="p-0.5 text-gray-500 hover:text-white transition-colors cursor-pointer"
                    >
                      {expandedFolders.nomusic ? (
                        <ChevronDown className="w-3.5 h-3.5" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5" />
                      )}
                    </button>
                    <Music2 className="w-4 h-4 text-emerald-400" />
                    <span className="font-bold">NoMusic</span>
                  </div>
                  <span className="px-1.5 py-0.5 rounded-md text-[10px] font-bold bg-emerald-950/40 text-emerald-400 border border-emerald-500/20">
                    {folderTree.nomusic.total}
                  </span>
                </div>

                {/* NoMusic Subfolders */}
                {expandedFolders.nomusic && (
                  <div className="pl-6 pr-1 py-1 space-y-0.5">
                    {folderTree.nomusic.subfolders.map(([subName, count]) => {
                      const isSelected =
                        selectedFolder.category === "nomusic" &&
                        selectedFolder.subfolder === subName;
                      const isDragOver =
                        dragOverFolder === `nomusic:${subName}`;
                      return (
                        <button
                          type="button"
                          key={`nomusic-sub-${subName}`}
                          onClick={() =>
                            setSelectedFolder({
                              category: "nomusic",
                              subfolder: subName,
                            })
                          }
                          onDragOver={(e) =>
                            handleDragOverFolder("nomusic", subName, e)
                          }
                          onDragLeave={handleDragLeaveFolder}
                          onDrop={(e) =>
                            handleDropOnFolder("nomusic", subName, e)
                          }
                          className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs transition-all text-left cursor-pointer ${
                            isDragOver
                              ? "bg-amber-500/30 border-2 border-amber-400 ring-2 ring-amber-500/40 text-white font-bold scale-[1.02]"
                              : isSelected
                              ? "bg-emerald-500/20 text-white font-bold border border-emerald-500/30"
                              : "text-gray-400 hover:text-gray-200 hover:bg-white/5 border border-transparent"
                          }`}
                          title={subName}
                        >
                          <div className="flex items-center space-x-2 truncate">
                            <Folder
                              className={`w-3.5 h-3.5 flex-shrink-0 ${
                                isDragOver
                                  ? "text-amber-300"
                                  : isSelected
                                  ? "text-emerald-400"
                                  : "text-gray-500"
                              }`}
                            />
                            <span className="truncate">{subName}</span>
                          </div>
                          <span className="text-[10px] text-gray-500 font-mono flex-shrink-0 ml-1">
                            {count}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>
        </motion.aside>
      )}
    </AnimatePresence>
  );
};
