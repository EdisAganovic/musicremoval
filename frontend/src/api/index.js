/**
 * API Client Layer
 * Centralized API communication for the application
 */
import axios from "axios";
import { BACKEND_URL } from "../config";

// Get base URL from environment or default to dynamic backend URL
const API_BASE =
  import.meta.env.VITE_API_BASE_URL || `${BACKEND_URL}/api`;

// Create axios instance with default config
const api = axios.create({
  baseURL: API_BASE,
  timeout: 300000, // 5 minute timeout for long FFmpeg operations
  headers: {
    "Content-Type": "application/json",
  },
});

// Request interceptor for logging/debugging
api.interceptors.request.use(
  (config) => {
    console.log(`[API] ${config.method?.toUpperCase()} ${config.url}`);
    return config;
  },
  (error) => {
    console.error("[API] Request error:", error);
    return Promise.reject(error);
  },
);

// Response interceptor for error handling
api.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error.code === "ECONNABORTED") {
      console.error("[API] Request timeout");
    } else if (error.response) {
      console.error(
        `[API] Error ${error.response.status}:`,
        error.response.data,
      );
    } else {
      console.error("[API] Network error:", error.message);
    }
    return Promise.reject(error);
  },
);

// Separation API endpoints
export const separationAPI = {
  upload: (file, model) => {
    const formData = new FormData();
    formData.append("file", file);
    formData.append("model", model);
    return api.post("/separate", formData, {
      headers: { "Content-Type": "multipart/form-data" },
    });
  },
  separateFile: (filePath, model) =>
    api.post("/separate-file", { file_path: filePath, model }),
  status: (taskId) => api.get(`/status/${taskId}`),
  scanFolder: (folderPath) =>
    api.post("/folder/scan", { folder_path: folderPath }),
  scanFileList: (filePaths) =>
    api.post("/folder/scan-files", { file_paths: filePaths }),
  processBatch: (queueId, model) =>
    api.post("/folder-queue/process", { queue_id: queueId, model }),
  removeFromQueue: (queueId, fileId) =>
    api.post("/folder-queue/remove", { queue_id: queueId, file_id: fileId }),
  batchStatus: (batchId) => api.get(`/batch-status/${batchId}`),
  getQueue: () => api.get("/separation/queue"),
  cancel: (taskId) => api.post(`/separation/cancel/${taskId}`),
  clearFinished: () => api.post("/separation/clear-finished"),
  estimate: (params) => api.get("/separation/estimate", { params }),
  stats: () => api.get("/separation/stats"),
};

// Download API endpoints
export const downloadAPI = {
  start: (url, format, formatId, subtitles, force = false) =>
    api.post("/download", { url, format, format_id: formatId, subtitles, force }),
  cancel: (taskId) => api.post("/download/cancel", { task_id: taskId }),
  formats: (url, checkPlaylist) =>
    api.post("/yt-formats", { url, check_playlist: checkPlaylist }),
  status: (taskId) => api.get(`/status/${taskId}`),
  getAll: () => api.get("/downloads"),
};

// Queue API endpoints
export const queueAPI = {
  add: (url, format, formatId, subtitles, autoSeparate) =>
    api.post("/queue/add", {
      url,
      format,
      format_id: formatId,
      subtitles,
      auto_separate: autoSeparate,
    }),
  addBatch: (videos, format, formatId, subtitles, autoSeparate) =>
    api.post("/queue/add-batch", {
      videos,
      format,
      format_id: formatId,
      subtitles,
      auto_separate: autoSeparate,
    }),
  remove: (queueId) => api.post("/queue/remove", { queue_id: queueId }),
  clear: () => api.post("/queue/clear"),
  start: () => api.post("/queue/start"),
  stop: () => api.post("/queue/stop"),
  get: () => api.get("/queue"),
};

// Library API endpoints
export const libraryAPI = {
  get: (config) => api.get("/library", config),
  openFile: (path) => api.post("/open-file", { path }),
  openFolder: (folderName) => {
    // Convert folder name to full path
    const folderPaths = {
      download: "download",
      nomusic: "nomusic",
    };
    const folderPath = folderPaths[folderName] || folderName;
    return api.post("/open-folder", { path: folderPath });
  },
  delete: (taskId, filePath) => {
    const payload = { task_id: taskId };
    if (filePath) {
      payload.file_path = filePath;
    }
    return api.post("/delete-file", payload);
  },
  rename: (taskId, newName) =>
    api.post("/rename-file", { task_id: taskId, new_name: newName }),
  move: (payload) => api.post("/library/move", payload),
  createFolder: (payload) => api.post("/library/create-folder", payload),
  getFolders: (config) => api.get("/library/folders", config),
  getProjectsIndex: (config) => api.get("/library/projects-index", config),
  getDuplicates: (config) => api.get("/library/duplicates", config),
  importFiles: (files, subfolder = "") => {
    const form = new FormData();
    files.forEach((f) => form.append("files", f));
    form.append("subfolder", subfolder);
    return api.post("/library/import", form, { headers: { "Content-Type": "multipart/form-data" } });
  },
};

// Notifications API endpoints
export const notificationsAPI = {
  get: () => api.get("/notifications"),
  markRead: () => api.post("/notifications/mark-read"),
  markSingleRead: (id) => api.post("/notifications/mark-single-read", { id }),
  clear: () => api.post("/notifications/clear"),
  test: () => api.post("/notifications/test"),
};

export default api;
