import React from "react";
import {
  Loader2,
  FolderOpen,
  Music,
  Download,
  Search,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";
import { LibraryItemRow } from "./LibraryItemRow.jsx";
import { useLanguage } from "../../i18n/LanguageContext";

export const LibraryTable = ({
  isLoading,
  items,
  filteredItems,
  selectedFolder,
  selectedItems,
  selectAll,
  paginatedItems,
  currentTrack,
  isPlaying,
  toggleSelect,
  selectRow,
  setDraggedItem,
  setDragOverFolder,
  handlePlayInBrowser,
  handleContextMenu,
  getFolderInfo,
  isVideoItem,
  openSourceLink,
  onRedownload,
  tagsMap,
  onSeparate,
  onAnalyze,
  handleDelete,
  currentPage,
  setCurrentPage,
  totalPages,
  pageSize,
  setPageSize,
  compact,
  processInfo,
  dupMap,
  openInStudio,
  openProject,
  typeFilter,
  clearFilters,
}) => {
  const { t } = useLanguage();
  if (isLoading) {
    return (
      <div className="text-center py-20 bg-dark-900/50 rounded-lg border border-white/5">
        <Loader2 className="w-8 h-8 animate-spin mx-auto text-primary-400 mb-3" />
        <p className="text-gray-400 font-medium">{t("lib.table.loading")}</p>
        <p className="text-gray-600 text-xs mt-1">
          {t("lib.table.scanning")}
        </p>
      </div>
    );
  }

  if (items.length === 0) {
    return (
      <div className="text-center py-20 bg-dark-900/50 rounded-lg border border-white/5">
        <FolderOpen className="w-16 h-16 mx-auto text-gray-600 mb-4" />
        <p className="text-gray-400 font-medium text-lg">{t("lib.table.noFiles")}</p>
        <p className="text-gray-600 text-sm mt-2">
          {t("lib.table.noFilesDesc")}
        </p>
      </div>
    );
  }

  if (filteredItems.length === 0 && typeFilter !== "all") {
    return (
      <div className="text-center py-16 bg-dark-900/50 rounded-lg border border-white/5">
        <Search className="w-12 h-12 mx-auto text-gray-600 mb-3" />
        <p className="text-gray-300 font-medium text-lg">{t("lib.table.nothingMatchesFilter")}</p>
        <button
          type="button"
          onClick={clearFilters}
          className="mt-4 px-4 py-2 rounded-xl bg-primary-500/20 hover:bg-primary-500/30 text-primary-200 text-sm font-bold border border-primary-400/30 cursor-pointer"
        >
          {t("lib.table.showAllFiles")}
        </button>
      </div>
    );
  }

  if (filteredItems.length === 0) {
    return (
      <div className="text-center py-20 bg-dark-900/50 rounded-lg border border-white/5">
        {selectedFolder.subfolder !== null ? (
          <>
            <FolderOpen className="w-16 h-16 mx-auto text-amber-500/40 mb-4" />
            <p className="text-gray-300 font-medium text-lg">
              {t("lib.table.folderEmpty", { name: selectedFolder.subfolder })}
            </p>
            <p className="text-gray-500 text-sm mt-2">
              {t("lib.table.folderEmptyHint", { name: selectedFolder.subfolder })}
            </p>
          </>
        ) : selectedFolder.category === "nomusic" ? (
          <>
            <Music className="w-16 h-16 mx-auto text-gray-600 mb-4" />
            <p className="text-gray-400 font-medium text-lg">
              {t("lib.table.noFilesInNoMusic")}
            </p>
            <p className="text-gray-600 text-sm mt-2">
              {t("lib.table.noFilesInNoMusicDesc")}
            </p>
          </>
        ) : selectedFolder.category === "download" ? (
          <>
            <Download className="w-16 h-16 mx-auto text-gray-600 mb-4" />
            <p className="text-gray-400 font-medium text-lg">
              {t("lib.table.noFilesInDownload")}
            </p>
            <p className="text-gray-600 text-sm mt-2">
              {t("lib.table.noFilesInDownloadDesc")}
            </p>
          </>
        ) : (
          <>
            <Search className="w-16 h-16 mx-auto text-gray-600 mb-4" />
            <p className="text-gray-400 font-medium text-lg">
              {t("lib.table.noSearchMatch")}
            </p>
            <p className="text-gray-600 text-sm mt-2">
              {t("lib.table.noSearchMatchDesc")}
            </p>
          </>
        )}
      </div>
    );
  }

  return (
    <>
      <div className="overflow-hidden rounded-lg border border-white/10 shadow-xl">
        <table className="w-full table-fixed">
          <colgroup>
            <col style={{ width: 76 }} />
            <col />
            <col style={{ width: compact ? 64 : 84 }} />
            {!compact && <col style={{ width: 84 }} />}
            {!compact && <col style={{ width: 120 }} />}
            <col style={{ width: compact ? 84 : 190 }} />
          </colgroup>
          <thead className="bg-dark-900/80 border-b border-white/10">
            <tr className="text-xs font-bold uppercase tracking-wider text-gray-400">
              <th className="px-3 py-2.5 text-left">
                <input
                  type="checkbox"
                  checked={
                    selectedItems.length === filteredItems.length &&
                    filteredItems.length > 0
                  }
                  onChange={selectAll}
                  className="w-4 h-4 rounded border-gray-600 bg-dark-700 text-primary-500 focus:ring-primary-500 cursor-pointer"
                />
              </th>
              <th className="px-4 py-2.5 text-left">{t("lib.table.colFile")}</th>
              <th className="px-3 py-2.5 text-left">{t("lib.table.colDur")}</th>
              {!compact && <th className="px-3 py-2.5 text-left">{t("lib.table.colSize")}</th>}
              {!compact && <th className="px-3 py-2.5 text-left">{t("lib.table.colQuality")}</th>}
              <th className="px-3 py-2.5 text-right">{t("lib.table.colActions")}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/5">
            {paginatedItems.map((item) => {
              const isCurrentTrack =
                currentTrack?.path === item.result_files?.[0];
              const isSelected = selectedItems.includes(item.task_id);
              return (
                <LibraryItemRow
                  key={item.task_id}
                  item={item}
                  isCurrentTrack={isCurrentTrack}
                  isPlaying={isPlaying}
                  isSelected={isSelected}
                  toggleSelect={toggleSelect}
                  selectRow={selectRow}
                  items={items}
                  selectedItems={selectedItems}
                  setDraggedItem={setDraggedItem}
                  setDragOverFolder={setDragOverFolder}
                  handlePlayInBrowser={handlePlayInBrowser}
                  handleContextMenu={handleContextMenu}
                  getFolderInfo={getFolderInfo}
                  isVideoItem={isVideoItem}
                  openSourceLink={openSourceLink}
                  onRedownload={onRedownload}
                  tags={tagsMap?.[item.task_id]}
                  onSeparate={onSeparate}
                  onAnalyze={onAnalyze}
                  handleDelete={handleDelete}
                  compact={compact}
                  processInfo={processInfo?.get(item.task_id)}
                  duplicateCount={dupMap?.get(String(item.result_files?.[0] || "").replace(/\\/g, "/").toLowerCase())}
                  openInStudio={openInStudio}
                  openProject={openProject}
                />
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Pagination Controls */}
      {filteredItems.length > 0 && (
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div className="flex items-center gap-2 text-xs text-gray-500">
            <span>{t("lib.table.page")}</span>
            <span className="text-white font-bold">{currentPage}</span>
            <span>{t("lib.table.ofPages", { total: totalPages })}</span>
            <select
              value={pageSize}
              onChange={(e) => setPageSize(Number(e.target.value))}
              className="ml-3 bg-dark-800 text-white text-xs border border-white/10 rounded-lg px-2 py-1 outline-none focus:border-primary-500/50 transition-colors cursor-pointer"
            >
              <option value={25}>{t("lib.table.perPage", { count: 25 })}</option>
              <option value={50}>{t("lib.table.perPage", { count: 50 })}</option>
              <option value={100}>{t("lib.table.perPage", { count: 100 })}</option>
              <option value={250}>{t("lib.table.perPage", { count: 250 })}</option>
            </select>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
              disabled={currentPage <= 1}
              className="p-2 bg-dark-800 hover:bg-dark-700 disabled:opacity-40 disabled:cursor-not-allowed text-gray-400 hover:text-white rounded-lg transition-all border border-white/10 cursor-pointer"
              title={t("lib.table.prevPage")}
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
              disabled={currentPage >= totalPages}
              className="p-2 bg-dark-800 hover:bg-dark-700 disabled:opacity-40 disabled:cursor-not-allowed text-gray-400 hover:text-white rounded-lg transition-all border border-white/10 cursor-pointer"
              title={t("lib.table.nextPage")}
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}
    </>
  );
};
