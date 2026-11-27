import React from "react";
import {
  PanelLeftOpen,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  FolderOpen,
  Search,
  CheckSquare,
  Square,
  Loader2,
  AudioLines,
  Trash2,
} from "lucide-react";

export const LibraryToolbar = ({
  sidebarOpen,
  setSidebarOpen,
  selectedFolder,
  setSelectedFolder,
  filteredItemsCount,
  isRefreshing,
  handleRefresh,
  openFolder,
  searchInputRef,
  searchQuery,
  setSearchQuery,
  sortBy,
  setSortBy,
  selectedItems,
  filteredItems,
  selectAll,
  handleBulkSeparate,
  isBulkSeparating,
  handleBulkDelete,
}) => {
  return (
    <>
      {/* Top Control Bar & Breadcrumbs */}
      <div className="bg-dark-900/80 backdrop-blur-xl border border-white/10 rounded-2xl p-3 flex flex-wrap items-center justify-between gap-3 shadow-lg">
        {/* Left: Sidebar Toggle + Current Folder Breadcrumb */}
        <div className="flex items-center space-x-2 sm:space-x-3 flex-wrap gap-y-2">
          {!sidebarOpen && (
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="px-3 py-1.5 bg-dark-800 hover:bg-dark-700 text-gray-300 hover:text-white rounded-xl border border-white/10 text-xs font-bold transition-all flex items-center gap-1.5 shadow-sm cursor-pointer"
              title="Show Folders Sidebar"
            >
              <PanelLeftOpen className="w-4 h-4 text-primary-400" />
              <span>Folders</span>
            </button>
          )}

          {selectedFolder.subfolder !== null && (
            <button
              type="button"
              onClick={() =>
                setSelectedFolder((prev) => ({ ...prev, subfolder: null }))
              }
              className="px-2.5 py-1.5 bg-primary-600/20 hover:bg-primary-600/30 text-primary-300 rounded-xl text-xs font-bold transition-all flex items-center gap-1 border border-primary-500/30 shadow-sm cursor-pointer"
              title="Back to root folders"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              <span>Back to Folders</span>
            </button>
          )}

          {/* Breadcrumbs */}
          <div className="flex items-center space-x-1.5 text-xs">
            <button
              type="button"
              onClick={() =>
                setSelectedFolder({ category: "all", subfolder: null })
              }
              className="text-gray-400 hover:text-white font-medium transition-colors cursor-pointer"
            >
              Library
            </button>
            <ChevronRight className="w-3.5 h-3.5 text-gray-600" />
            {selectedFolder.category === "all" &&
            selectedFolder.subfolder === null ? (
              <span className="px-2 py-0.5 bg-primary-500/10 text-primary-300 rounded-md font-bold border border-primary-500/20">
                Root Files
              </span>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() =>
                    setSelectedFolder({
                      category: selectedFolder.category,
                      subfolder: null,
                    })
                  }
                  className={`hover:underline font-bold cursor-pointer ${
                    selectedFolder.category === "download"
                      ? "text-red-400"
                      : "text-emerald-400"
                  }`}
                >
                  {selectedFolder.category === "download"
                    ? "Download"
                    : "NoMusic"}
                </button>
                {selectedFolder.subfolder && (
                  <>
                    <ChevronRight className="w-3.5 h-3.5 text-gray-600" />
                    <span
                      className="px-2 py-0.5 bg-amber-500/15 text-amber-300 rounded-md font-bold border border-amber-500/30 truncate max-w-[200px]"
                      title={selectedFolder.subfolder}
                    >
                      {selectedFolder.subfolder}
                    </span>
                  </>
                )}
              </>
            )}
            <span className="text-gray-500 ml-1">
              ({filteredItemsCount} files)
            </span>
          </div>
        </div>

        {/* Right: Quick Action Buttons */}
        <div className="flex items-center space-x-2">
          {/* Refresh Button */}
          <button
            type="button"
            onClick={handleRefresh}
            disabled={isRefreshing}
            className={`p-2 rounded-xl transition-all border cursor-pointer ${
              isRefreshing
                ? "bg-primary-400/20 text-primary-400 border-primary-400/50 cursor-not-allowed"
                : "bg-primary-400/10 hover:bg-primary-400/20 text-primary-400 hover:text-amber-300 border-primary-400/30"
            }`}
            title="Refresh library"
          >
            <RefreshCw
              className="w-3.5 h-3.5"
              style={isRefreshing ? { animation: "spin 1s linear infinite" } : {}}
            />
          </button>

          {/* Open in Explorer */}
          <button
            type="button"
            onClick={() => {
              const target =
                selectedFolder.category === "nomusic" ? "nomusic" : "download";
              openFolder(target);
            }}
            className="px-3 py-1.5 bg-dark-800 hover:bg-dark-700 text-gray-400 hover:text-white text-xs font-bold rounded-xl transition-all border border-white/10 flex items-center gap-1.5 cursor-pointer"
            title="Open current folder in file explorer"
          >
            <FolderOpen className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Open in Explorer</span>
          </button>
        </div>
      </div>

      {/* Filter and Search Bar */}
      <div className="flex gap-3 flex-wrap items-center">
        {/* Search Input */}
        <div className="flex-1 min-w-64 relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-500" />
          <input
            ref={searchInputRef}
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search in current folder (Ctrl+F)"
            className="w-full bg-dark-800/90 text-white text-sm border border-white/10 rounded-xl pl-10 pr-4 py-2 outline-none focus:border-primary-500/50 transition-colors"
          />
        </div>

        {/* Sort Dropdown */}
        <select
          value={sortBy}
          onChange={(e) => setSortBy(e.target.value)}
          className="bg-dark-800 text-white text-sm border border-white/10 rounded-xl px-3 py-2 outline-none focus:border-primary-500/50 transition-colors cursor-pointer"
        >
          <option value="date">Date</option>
          <option value="duration">Duration</option>
        </select>

        {/* Select All */}
        <button
          type="button"
          onClick={selectAll}
          className="px-3 py-2 bg-dark-800 hover:bg-dark-700 text-gray-400 hover:text-white text-sm font-bold rounded-xl transition-all border border-white/10 flex items-center gap-2 cursor-pointer"
          title="Select All"
        >
          {selectedItems.length === filteredItems.length &&
          filteredItems.length > 0 ? (
            <CheckSquare className="w-4 h-4 text-primary-400" />
          ) : (
            <Square className="w-4 h-4" />
          )}
        </button>

        {/* Bulk Separate */}
        {selectedItems.length > 0 && (
          <button
            type="button"
            onClick={handleBulkSeparate}
            disabled={isBulkSeparating}
            className="px-3 py-2 bg-emerald-600/10 hover:bg-emerald-600/20 disabled:opacity-50 disabled:cursor-not-allowed text-emerald-400 hover:text-emerald-300 text-sm font-bold rounded-xl transition-all border border-emerald-500/20 flex items-center gap-2 cursor-pointer"
            title="Separate vocals for all selected files"
          >
            {isBulkSeparating ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <AudioLines className="w-4 h-4" />
            )}
            <span>Separate {selectedItems.length}</span>
          </button>
        )}

        {/* Bulk Delete */}
        {selectedItems.length > 0 && (
          <button
            type="button"
            onClick={handleBulkDelete}
            className="px-3 py-2 bg-red-600/20 hover:bg-red-600/30 text-red-400 hover:text-red-300 text-sm font-bold rounded-xl transition-all border border-red-500/20 flex items-center gap-2 cursor-pointer"
          >
            <Trash2 className="w-4 h-4" />
            <span>Delete {selectedItems.length}</span>
          </button>
        )}
      </div>
    </>
  );
};
