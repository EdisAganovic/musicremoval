import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { motion, AnimatePresence } from "framer-motion";
import { Trash2, Edit3, FolderPlus, Download, Music2, X } from "lucide-react";
import { libraryAPI } from "../../api/index.js";
import toast from "react-hot-toast";
import { VideoPlaybackNotice } from "../VideoPlaybackNotice";
import { describeVideoFailure } from "../../utils/describeVideoFailure";
import { useLanguage } from "../../i18n/LanguageContext";

export const VideoPreviewModal = ({ videoPreview, setVideoPreview }) => {
  const { t } = useLanguage();
  const [playbackIssue, setPlaybackIssue] = useState(null);
  useEffect(() => { setPlaybackIssue(null); }, [videoPreview?.url]);
  if (!videoPreview) return null;
  const openDesktop = () =>
    libraryAPI.openFile(videoPreview.path).catch(() => toast.error(t("lib.modal.cannotOpenVideo")));
  const checkPlayback = (e) => setPlaybackIssue(describeVideoFailure(e.currentTarget, videoPreview.title));

  return createPortal(
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
      onClick={() => setVideoPreview(null)}
      role="dialog"
      aria-modal="true"
      aria-label={t("lib.modal.videoPreviewAria", { title: videoPreview.title })}
    >
      <div
        className="w-full max-w-5xl overflow-hidden rounded-2xl border border-white/10 bg-dark-900 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-4 border-b border-white/10 px-4 py-3">
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase tracking-wider text-primary-400">
              {t("lib.modal.videoPreviewTitle")}
            </p>
            <h3
              className="truncate text-sm font-medium text-white"
              title={videoPreview.title}
            >
              {videoPreview.title}
            </h3>
          </div>
          <button
            type="button"
            onClick={() => setVideoPreview(null)}
            className="rounded-lg p-2 text-gray-400 transition-colors hover:bg-white/10 hover:text-white"
            title={t("lib.modal.closeVideoPreview")}
            aria-label={t("lib.modal.closeVideoPreview")}
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="bg-black">
          {playbackIssue && (
            <div className="p-6">
              <VideoPlaybackNotice message={playbackIssue} onOpenExternal={openDesktop} />
            </div>
          )}
          <video
            key={videoPreview.url}
            className={`mx-auto max-h-[72vh] w-full ${playbackIssue ? "hidden" : ""}`}
            controls
            autoPlay
            preload="metadata"
            src={videoPreview.url}
            onError={checkPlayback}
            onLoadedMetadata={checkPlayback}
          >
            {t("lib.modal.browserNoVideo")}
          </video>
        </div>
        <div className="flex justify-end gap-2 border-t border-white/10 px-4 py-3">
          <button
            type="button"
            onClick={openDesktop}
            className="rounded-lg bg-dark-800 px-3 py-2 text-xs font-medium text-gray-300 transition-colors hover:bg-dark-700 hover:text-white"
          >
            {t("lib.modal.openDesktop")}
          </button>
          <button
            type="button"
            onClick={() => setVideoPreview(null)}
            className="rounded-lg bg-primary-600 px-3 py-2 text-xs font-medium text-white transition-colors hover:bg-primary-500"
          >
            {t("lib.modal.close")}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};

export const DeleteConfirmModal = ({
  deleteConfirm,
  setDeleteConfirm,
  executeBulkDelete,
  executeDelete,
}) => {
  const { t } = useLanguage();
  if (!deleteConfirm) return null;

  return createPortal(
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm"
        onClick={() => setDeleteConfirm(null)}
      >
        <motion.div
          initial={{ scale: 0.95, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          exit={{ scale: 0.95, opacity: 0 }}
          onClick={(e) => e.stopPropagation()}
          className="bg-dark-900 border border-white/10 rounded-2xl p-6 max-w-md w-full shadow-2xl"
        >
          <div className="flex items-center space-x-3 mb-4">
            <div className="p-3 bg-red-600/20 rounded-full">
              <Trash2 className="w-6 h-6 text-red-500" />
            </div>
            <h3 className="text-xl font-bold text-white">{t("lib.modal.confirmDelete")}</h3>
          </div>

          <p className="text-gray-300 mb-6">
            {deleteConfirm.type === "bulk"
              ? t("lib.modal.deleteBulkMsg", { count: deleteConfirm.count })
              : t("lib.modal.deleteSingleMsg")}
            <br />
            <br />
            <span className="text-red-400 font-medium text-sm">
              {t("lib.modal.cannotUndo")}
            </span>
          </p>

          <div className="flex gap-3">
            <button
              type="button"
              onClick={() => setDeleteConfirm(null)}
              className="flex-1 px-4 py-3 bg-dark-800 hover:bg-dark-700 text-gray-300 hover:text-white rounded-xl font-bold transition-all border border-white/10 cursor-pointer"
            >
              {t("lib.modal.cancel")}
            </button>
            <button
              type="button"
              onClick={() => {
                if (deleteConfirm.type === "bulk") {
                  executeBulkDelete();
                } else {
                  executeDelete(deleteConfirm.id, deleteConfirm.path);
                }
                setDeleteConfirm(null);
              }}
              className="flex-1 px-4 py-3 bg-gradient-to-r from-red-600 to-red-500 hover:from-red-500 hover:to-red-400 text-white rounded-xl font-bold transition-all shadow-lg shadow-red-600/30 cursor-pointer"
            >
              {t("lib.modal.yesDelete")}
            </button>
          </div>
        </motion.div>
      </motion.div>
    </AnimatePresence>,
    document.body
  );
};

export const RenameModal = ({
  renameConfirm,
  setRenameConfirm,
  executeRename,
}) => {
  const { t } = useLanguage();
  if (!renameConfirm) return null;

  return createPortal(
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm"
        onClick={() => setRenameConfirm(null)}
      >
        <motion.div
          initial={{ scale: 0.95, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          exit={{ scale: 0.95, opacity: 0 }}
          onClick={(e) => e.stopPropagation()}
          className="bg-dark-900 border border-white/10 rounded-2xl p-6 max-w-md w-full shadow-2xl"
        >
          <div className="flex items-center space-x-3 mb-4">
            <div className="p-3 bg-primary-600/20 rounded-full">
              <Edit3 className="w-6 h-6 text-primary-500" />
            </div>
            <h3 className="text-xl font-bold text-white">{t("lib.modal.renameFile")}</h3>
          </div>

          <div className="space-y-4 mb-6">
            <p className="text-xs text-gray-400">
              {t("lib.modal.renameHint")}
            </p>
            <input
              autoFocus
              type="text"
              value={renameConfirm.newName}
              onChange={(e) =>
                setRenameConfirm({ ...renameConfirm, newName: e.target.value })
              }
              onKeyDown={(e) => {
                if (e.key === "Enter") executeRename();
                if (e.key === "Escape") setRenameConfirm(null);
              }}
              className="w-full bg-dark-800 text-white text-sm border border-white/10 rounded-lg px-4 py-3 outline-none focus:border-primary-500/50 transition-colors"
              placeholder={t("lib.modal.renamePlaceholder")}
            />
          </div>

          <div className="flex gap-3">
            <button
              type="button"
              onClick={() => setRenameConfirm(null)}
              className="flex-1 px-4 py-3 bg-dark-800 hover:bg-dark-700 text-gray-300 hover:text-white rounded-xl font-bold transition-all border border-white/10 cursor-pointer"
            >
              {t("lib.modal.cancel")}
            </button>
            <button
              type="button"
              onClick={executeRename}
              disabled={!renameConfirm.newName || !renameConfirm.newName.trim()}
              className="flex-1 px-4 py-3 bg-primary-400 hover:bg-amber-300 text-dark-950 rounded-xl font-bold transition-all shadow-lg shadow-primary-500/20 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
            >
              {t("lib.modal.renameBtn")}
            </button>
          </div>
        </motion.div>
      </motion.div>
    </AnimatePresence>,
    document.body
  );
};

export const CreateFolderModal = ({
  showNewFolderModal,
  setShowNewFolderModal,
  newFolderName,
  setNewFolderName,
  newFolderCategory,
  setNewFolderCategory,
  handleCreateFolderSubmit,
}) => {
  const { t } = useLanguage();
  if (!showNewFolderModal) return null;

  return createPortal(
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm"
        onClick={() => setShowNewFolderModal(false)}
      >
        <motion.div
          initial={{ scale: 0.95, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          exit={{ scale: 0.95, opacity: 0 }}
          onClick={(e) => e.stopPropagation()}
          className="bg-dark-900 border border-white/10 rounded-2xl p-6 max-w-md w-full shadow-2xl"
        >
          <div className="flex items-center space-x-3 mb-4">
            <div className="p-3 bg-amber-500/20 rounded-full">
              <FolderPlus className="w-6 h-6 text-amber-400" />
            </div>
            <div>
              <h3 className="text-xl font-bold text-white">{t("lib.modal.createFolder")}</h3>
              <p className="text-xs text-gray-400">
                {t("lib.modal.createFolderSub")}
              </p>
            </div>
          </div>

          <form onSubmit={handleCreateFolderSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-bold text-gray-400 uppercase tracking-wider mb-2">
                {t("lib.modal.folderLocation")}
              </label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setNewFolderCategory("download")}
                  className={`p-3 rounded-xl border text-xs font-bold flex items-center justify-center gap-2 transition-all cursor-pointer ${
                    newFolderCategory === "download"
                      ? "bg-red-600/20 border-red-500/50 text-red-300 shadow-sm"
                      : "bg-dark-800 border-white/10 text-gray-400 hover:text-white"
                  }`}
                >
                  <Download className="w-4 h-4 text-red-400" />
                  <span>{t("lib.sidebar.download")}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setNewFolderCategory("nomusic")}
                  className={`p-3 rounded-xl border text-xs font-bold flex items-center justify-center gap-2 transition-all cursor-pointer ${
                    newFolderCategory === "nomusic"
                      ? "bg-emerald-600/20 border-emerald-500/50 text-emerald-300 shadow-sm"
                      : "bg-dark-800 border-white/10 text-gray-400 hover:text-white"
                  }`}
                >
                  <Music2 className="w-4 h-4 text-emerald-400" />
                  <span>{t("lib.sidebar.nomusic")}</span>
                </button>
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-gray-400 uppercase tracking-wider mb-2">
                {t("lib.modal.folderName")}
              </label>
              <input
                type="text"
                autoFocus
                value={newFolderName}
                onChange={(e) => setNewFolderName(e.target.value)}
                placeholder={t("lib.modal.folderPlaceholder")}
                className="w-full bg-dark-800 text-white border border-white/10 rounded-xl px-4 py-2.5 text-sm outline-none focus:border-amber-500/50 transition-colors"
              />
            </div>

            <div className="flex gap-3 pt-2">
              <button
                type="button"
                onClick={() => setShowNewFolderModal(false)}
                className="flex-1 px-4 py-2.5 bg-dark-800 hover:bg-dark-700 text-gray-300 hover:text-white rounded-xl font-bold transition-all border border-white/10 text-sm cursor-pointer"
              >
                {t("lib.modal.cancel")}
              </button>
              <button
                type="submit"
                disabled={!newFolderName.trim()}
                className="flex-1 px-4 py-2.5 bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 disabled:opacity-50 text-white rounded-xl font-bold transition-all shadow-lg shadow-amber-500/30 text-sm flex items-center justify-center gap-2 cursor-pointer"
              >
                <FolderPlus className="w-4 h-4" />
                <span>{t("lib.modal.createFolderBtn")}</span>
              </button>
            </div>
          </form>
        </motion.div>
      </motion.div>
    </AnimatePresence>,
    document.body
  );
};
