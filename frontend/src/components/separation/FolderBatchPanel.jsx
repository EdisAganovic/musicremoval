import React from "react";
import { motion } from "framer-motion";
import { FolderInput, Loader2 } from "lucide-react";
import { QueueFileList } from "./QueueFileList.jsx";

export const FolderBatchPanel = ({
  processingMode,
  isScanning,
  folderPath,
  setFolderPath,
  handleFolderScan,
  batchFiles,
  setBatchFiles,
  status,
  currentStep,
  progress,
  batchListRef,
  handleToggleFile,
  handleRemoveFile,
}) => {
  if (processingMode !== "folder") return null;

  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      className="space-y-4"
    >
      <div className="relative group">
        <div className="absolute -inset-1 bg-gradient-to-r from-primary-600 to-accent-600 rounded-xl blur opacity-25 group-hover:opacity-60 transition duration-500"></div>
        <div className="relative bg-dark-900 rounded-xl border border-white/10 shadow-xl p-6">
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center space-x-3">
              <div className="p-3 bg-primary-600/20 rounded-lg">
                <FolderInput className="w-6 h-6 text-primary-400" />
              </div>
              <div>
                <h3 className="text-white font-bold text-lg">Select Folder</h3>
                <p className="text-xs text-gray-500">
                  Process all media files in folder
                </p>
              </div>
            </div>
          </div>

          <div className="space-y-3">
            {/* Folder Path Input */}
            <div className="flex items-center space-x-2">
              <input
                type="text"
                disabled={isScanning}
                value={folderPath || ""}
                onChange={(e) => setFolderPath(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && handleFolderScan()}
                placeholder="C:\Users\YourName\Videos"
                className="flex-1 bg-dark-800 text-white text-sm border border-white/10 rounded-lg px-3 py-3 outline-none focus:border-primary-500/50 transition-colors font-mono"
              />
              <button
                type="button"
                onClick={handleFolderScan}
                disabled={!folderPath || isScanning}
                title={
                  !folderPath
                    ? "Please enter a folder path first"
                    : "Scan folder for media files"
                }
                className="px-6 py-3 bg-gradient-to-r from-primary-600 to-accent-600 hover:from-primary-500 hover:to-accent-500 disabled:opacity-50 disabled:cursor-not-allowed text-white text-sm font-bold rounded-lg transition-all flex items-center space-x-2 min-w-[120px] justify-center cursor-pointer"
              >
                {isScanning ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Scanning...</span>
                  </>
                ) : (
                  <>
                    <FolderInput className="w-4 h-4" />
                    <span>Scan</span>
                  </>
                )}
              </button>
            </div>

            <div className="flex items-start space-x-2 p-3 bg-dark-800/50 rounded-lg border border-white/5">
              <span className="text-lg">💡</span>
              <div className="text-xs text-gray-400 space-y-1">
                <p>
                  <strong className="text-gray-300">
                    How to get folder path:
                  </strong>
                </p>
                <ol className="list-decimal list-inside space-y-0.5 ml-1">
                  <li>Open folder in Windows Explorer</li>
                  <li>Click on address bar at top</li>
                  <li>Copy path (Ctrl+C)</li>
                  <li>Paste above (Ctrl+V) and click Scan</li>
                </ol>
              </div>
            </div>
          </div>
          <QueueFileList
            batchFiles={batchFiles}
            setBatchFiles={setBatchFiles}
            status={status}
            currentStep={currentStep}
            progress={progress}
            batchListRef={batchListRef}
            handleToggleFile={handleToggleFile}
            handleRemoveFile={handleRemoveFile}
          />
        </div>
      </div>
    </motion.div>
  );
};
