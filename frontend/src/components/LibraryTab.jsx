import { useState, useEffect, useRef, useMemo, memo } from 'react';
import { createPortal } from 'react-dom';
import axios from 'axios';
import { toast } from 'react-hot-toast';
import { libraryAPI, separationAPI } from '../api/index.js';
import { BACKEND_URL } from '../config';
import { useAudioPlayer } from '../contexts/AudioPlayerContext';

import { ROFORMER_NAMES } from './library/libraryConstants.js';
import { LibraryFolderSidebar } from './library/LibraryFolderSidebar.jsx';
import { LibraryToolbar } from './library/LibraryToolbar.jsx';
import { LibraryTable } from './library/LibraryTable.jsx';
import { LibraryContextMenu } from './library/LibraryContextMenu.jsx';
import { VideoPreviewModal, DeleteConfirmModal, RenameModal, CreateFolderModal } from './library/LibraryModals.jsx';


const LibraryTab = ({ onSeparate, onBulkSeparate, onAnalyze, onSendToStudio, isActive }) => {
    const [items, setItems] = useState([]);
    const [searchQuery, setSearchQuery] = useState('');
    const [selectedItems, setSelectedItems] = useState([]);
    const [sortBy, setSortBy] = useState('date');
    const [selectedFolder, setSelectedFolder] = useState({ category: 'all', subfolder: null });
    const [sidebarOpen, setSidebarOpen] = useState(true);
    const [expandedFolders, setExpandedFolders] = useState({ download: true, nomusic: true });
    const [folderSizes, setFolderSizes] = useState({ download: '0 MB', nomusic: '0 MB' });
    const [isRefreshing, setIsRefreshing] = useState(false);
    const [isLoading, setIsLoading] = useState(true);

    // Drag and Drop state
    const [draggedItem, setDraggedItem] = useState(null);
    const [dragOverFolder, setDragOverFolder] = useState(null); // format: `${category}:${subfolder}`
    const [showNewFolderModal, setShowNewFolderModal] = useState(false);
    const [newFolderName, setNewFolderName] = useState('');
    const [newFolderCategory, setNewFolderCategory] = useState('download');
    const [diskFolders, setDiskFolders] = useState({ download: [], nomusic: [] });

    // Helper to extract folder category and subfolder name from file path
    const getFolderInfo = (item) => {
        const rawPath = item.result_files?.[0] || item.source_file || item.file_path || '';
        const normalized = ('/' + rawPath.replace(/\\/g, '/')).replace(/\/+/g, '/');
        const lower = normalized.toLowerCase();
        
        const downloadIdx = lower.indexOf('/download/');
        const nomusicIdx = lower.indexOf('/nomusic/');
        
        if (downloadIdx !== -1) {
            const rest = normalized.slice(downloadIdx + '/download/'.length);
            const parts = rest.split('/').filter(Boolean);
            const sub = parts.length > 1 ? parts[0] : '(Direct Files)';
            return { category: 'download', subfolder: sub };
        }
        if (nomusicIdx !== -1) {
            const rest = normalized.slice(nomusicIdx + '/nomusic/'.length);
            const parts = rest.split('/').filter(Boolean);
            const sub = parts.length > 1 ? parts[0] : '(Direct Files)';
            return { category: 'nomusic', subfolder: sub };
        }
        return { category: 'other', subfolder: '(Direct Files)' };
    };

    // Calculate dynamic folder hierarchy and counts (including empty disk folders)
    const folderTree = useMemo(() => {
        const downloadMap = {};
        const nomusicMap = {};
        let totalDownload = 0;
        let totalNomusic = 0;

        // Initialize with all discovered disk folders so even empty folders are visible
        (diskFolders.download || []).forEach(name => {
            downloadMap[name] = 0;
        });
        (diskFolders.nomusic || []).forEach(name => {
            nomusicMap[name] = 0;
        });

        items.forEach(item => {
            const { category, subfolder } = getFolderInfo(item);
            if (category === 'download') {
                totalDownload++;
                downloadMap[subfolder] = (downloadMap[subfolder] || 0) + 1;
            } else if (category === 'nomusic') {
                totalNomusic++;
                nomusicMap[subfolder] = (nomusicMap[subfolder] || 0) + 1;
            }
        });

        return {
            all: items.length,
            download: {
                total: totalDownload,
                directCount: downloadMap['(Direct Files)'] || 0,
                subfolders: Object.entries(downloadMap).sort(([a], [b]) => a[0].localeCompare(b[0]))
            },
            nomusic: {
                total: totalNomusic,
                directCount: nomusicMap['(Direct Files)'] || 0,
                subfolders: Object.entries(nomusicMap).sort(([a], [b]) => a[0].localeCompare(b[0]))
            }
        };
    }, [items, diskFolders]);

    // Subfolder cards visible when at root level
    const visibleSubfolders = useMemo(() => {
        if (selectedFolder.subfolder !== null) return []; // Currently inside a folder
        
        if (selectedFolder.category === 'download') {
            return folderTree.download.subfolders
                .filter(([name]) => name !== '(Direct Files)')
                .map(([name, count]) => ({ category: 'download', name, count }));
        }
        if (selectedFolder.category === 'nomusic') {
            return folderTree.nomusic.subfolders
                .filter(([name]) => name !== '(Direct Files)')
                .map(([name, count]) => ({ category: 'nomusic', name, count }));
        }
        
        // 'all' category: list all subfolders from both download and nomusic
        const allSubs = [];
        folderTree.download.subfolders.forEach(([name, count]) => {
            if (name !== '(Direct Files)') allSubs.push({ category: 'download', name, count });
        });
        folderTree.nomusic.subfolders.forEach(([name, count]) => {
            if (name !== '(Direct Files)') allSubs.push({ category: 'nomusic', name, count });
        });
        return allSubs;
    }, [selectedFolder, folderTree]);

    // Filter and sort items: show only root files at root level, or specific
    // folder items when a subfolder is selected.
    const filteredItems = useMemo(() => {
        return items.filter(item => {
            const filePath = (item.result_files?.[0] || '').toLowerCase();
            const normalizedPath = filePath.replace(/\\/g, '/');
            const query = searchQuery.toLowerCase();

            // Folder & Subfolder Filter (Show only root files when at root level)
            const { category, subfolder } = getFolderInfo(item);
            if (selectedFolder.category !== 'all') {
                if (category !== selectedFolder.category) return false;
            }

            if (selectedFolder.subfolder === null) {
                // Root only: only show files directly in root.
                if (subfolder !== '(Direct Files)') return false;
            } else {
                // Inside specific subfolder
                if (subfolder !== selectedFolder.subfolder) return false;
            }

            return normalizedPath.includes(query) || (item.title || '').toLowerCase().includes(query) || (item.filename || '').toLowerCase().includes(query);
        }).sort((a, b) => {
            if (sortBy === 'date') {
                const timeA = a.created_at || 0;
                const timeB = b.created_at || 0;
                return timeB - timeA;
            } else if (sortBy === 'duration') {
                const parseDuration = (dur) => {
                    if (!dur || dur === 'N/A') return 0;
                    const parts = dur.split(':').map(Number);
                    if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
                    if (parts.length === 2) return parts[0] * 60 + parts[1];
                    return parseFloat(dur) || 0;
                };
                return parseDuration(b.metadata?.duration) - parseDuration(a.metadata?.duration);
            }
            return 0;
        });
    }, [items, selectedFolder, searchQuery, sortBy]);

    // Pagination
    const [currentPage, setCurrentPage] = useState(1);
    const [pageSize, setPageSize] = useState(50);

    // Modal state for delete confirmations
    const [deleteConfirm, setDeleteConfirm] = useState(null); // { type: 'single' | 'bulk', id?: string, path?: string, count?: number }

    // Context menu state
    const [contextMenu, setContextMenu] = useState(null); // { x, y, item }

    // Rename state
    const [renameConfirm, setRenameConfirm] = useState(null); // { item, newName }
    const [videoPreview, setVideoPreview] = useState(null); // { title, path, url }

    // Refs for cleanup
    const abortControllerRef = useRef(null);
    const sizeAbortRef = useRef(null);
    const searchInputRef = useRef(null);

    // In-browser Audio Player
    const { playTrack, currentTrack, isPlaying } = useAudioPlayer();

    const getItemPath = (item) => item?.result_files?.[0] || item?.file_path || item?.source_file || item?.path;

    const isVideoItem = (item, filePath = getItemPath(item)) => {
        if (item?.metadata?.is_video) return true;
        return ['mp4', 'webm', 'mkv', 'mov', 'avi', 'm4v'].includes(
            filePath?.split('.').pop()?.toLowerCase()
        );
    };

    const openSourceLink = (item) => {
        const sourceUrl = item?.source_url || item?.url;
        if (!sourceUrl) {
            toast.error('No original source link was saved for this file.');
            return;
        }
        window.open(sourceUrl, '_blank', 'noopener,noreferrer');
    };

    const handlePlayInBrowser = (item) => {
        const filePath = getItemPath(item);
        if (!filePath) {
            console.warn("[Library] Cannot play item - missing file path:", item);
            toast.error("File path not available");
            return;
        }

        const fileName = item.filename || item.title || filePath.split(/[\\/]/).pop();
        const ext = filePath.split('.').pop()?.toLowerCase() || 'mp3';
        const isVocal = filePath.toLowerCase().includes('vocal');
        const isInstrumental = filePath.toLowerCase().includes('instrumental') || filePath.toLowerCase().includes('karaoke');
        const streamUrl = `${BACKEND_URL}/api/media/stream?path=${encodeURIComponent(filePath)}`;

        if (isVideoItem(item, filePath)) {
            setVideoPreview({ title: fileName, path: filePath, url: streamUrl });
            return;
        }

        console.log("[Library] Triggering in-browser play:", { filePath, fileName });

        playTrack({
            url: streamUrl,
            title: fileName,
            path: filePath,
            type: isVocal ? 'vocal' : isInstrumental ? 'instrumental' : 'audio',
            badge: ext.toUpperCase()
        });
        toast.success(`Loading: ${fileName}`);
    };

    const fetchLibrary = async (isInitial = false) => {
        setIsRefreshing(true);
        if (isInitial || items.length === 0) {
            setIsLoading(true);
        }
        // Cancel previous request if still pending
        if (abortControllerRef.current) {
            abortControllerRef.current.abort();
        }
        abortControllerRef.current = new AbortController();

        try {
            const [libRes, foldRes] = await Promise.allSettled([
                libraryAPI.get({ signal: abortControllerRef.current.signal }),
                libraryAPI.getFolders()
            ]);

            if (libRes.status === 'fulfilled' && libRes.value?.data) {
                setItems(Array.isArray(libRes.value.data) ? libRes.value.data : []);
            }
            if (foldRes.status === 'fulfilled' && foldRes.value?.data) {
                setDiskFolders(foldRes.value.data);
            }
        } catch (err) {
            // Silently ignore abort errors (expected when switching tabs)
            if (err.name === 'AbortError' || err.name === 'CanceledError') {
                return;
            }
            console.error("Failed to fetch library", err);
        } finally {
            setIsLoading(false);
            setIsRefreshing(false);
        }
    };

    const silentRefresh = async () => {
        try {
            const [libRes, foldRes] = await Promise.allSettled([
                libraryAPI.get(),
                libraryAPI.getFolders()
            ]);
            if (libRes.status === 'fulfilled' && libRes.value?.data) {
                setItems(Array.isArray(libRes.value.data) ? libRes.value.data : []);
            }
            if (foldRes.status === 'fulfilled' && foldRes.value?.data) {
                setDiskFolders(foldRes.value.data);
            }
        } catch (_) {}
    };

    const fetchFolderSizes = async () => {
        // Cancel previous request if still pending
        if (sizeAbortRef.current) {
            sizeAbortRef.current.abort();
        }
        sizeAbortRef.current = new AbortController();

        try {
            const response = await axios.get(`${BACKEND_URL}/api/library/storage`, {
                signal: sizeAbortRef.current.signal
            });
            setFolderSizes({
                download: response.data?.download_size ?? '0 MB',
                nomusic: response.data?.output_size ?? '0 MB'
            });
        } catch (err) {
            // Silently ignore abort errors (expected when switching tabs)
            if (err.name === 'AbortError' || err.name === 'CanceledError') {
                return;
            }
            // Only log actual errors
            console.error("Failed to fetch folder sizes", err);
        }
    };

    // Close context menu on outside click
    useEffect(() => {
        const handleClickOutside = (_e) => {
            if (contextMenu) {
                setContextMenu(null);
            }
        };
        document.addEventListener('click', handleClickOutside);
        return () => document.removeEventListener('click', handleClickOutside);
    }, [contextMenu]);

    // Handle context menu positioning
    const handleContextMenu = (e, item) => {
        e.preventDefault();
        const menuWidth = 200;
        const menuHeight = 280;

        // Use clientX/clientY for viewport-relative position
        let x = e.clientX;
        let y = e.clientY;

        // If menu would go off right edge, position it to the left of cursor
        if (x + menuWidth > window.innerWidth) {
            x = x - menuWidth;
        }

        // If menu would go off bottom edge, position it above cursor
        if (y + menuHeight > window.innerHeight) {
            y = y - menuHeight;
        }

        // Ensure minimum margins
        x = Math.max(10, x);
        y = Math.max(10, y);

        setContextMenu({ x, y, item });
    };

    const handleRefresh = async () => {
        // The list and the folder sizes are independent: load them together
        await Promise.all([fetchLibrary(), fetchFolderSizes()]);
    };

    const executeDelete = async (taskId, filePath) => {
        try {
            // Optimistically remove from UI immediately
            setItems(prev => prev.filter(item => item.task_id !== taskId && item.result_files?.[0] !== filePath));

            await libraryAPI.delete(taskId, filePath);

            // Show success toast with undo
            const fileName = filePath?.split(/[\\/]/).pop() || 'File';
            toast.success(`Deleted "${fileName}"`);
            await silentRefresh();
        } catch (err) {
            console.error("Failed to delete file", err);
            toast.error("Failed to delete file");
            // Reload library to restore correct state if delete failed
            await silentRefresh();
        }
    };

    const handleDelete = (taskId, filePath) => {
        setDeleteConfirm({ type: 'single', id: taskId, path: filePath });
    };

    const executeBulkDelete = async () => {
        try {
            // Store deleted items for potential undo
            const deletedItems = items.filter(item => selectedItems.includes(item.task_id));

            // Optimistically remove from UI immediately
            setItems(prev => prev.filter(item => !selectedItems.includes(item.task_id)));
            setSelectedItems([]);

            // Delete files
            for (const item of items) {
                if (selectedItems.includes(item.task_id)) {
                    const filePath = item.result_files?.[0];
                    await libraryAPI.delete(item.task_id, filePath);
                }
            }

            // Show success toast
            toast.success(`Deleted ${deletedItems.length} file${deletedItems.length !== 1 ? 's' : ''}`);

            // If current filter has no files left, switch to "All Files"
            if (filteredItems.length === selectedItems.length) {
                setSelectedFolder({ category: 'all', subfolder: null });
            }
            await silentRefresh();
        } catch (err) {
            console.error("Failed to bulk delete", err);
            toast.error("Failed to delete files");
            // Reload library to restore correct state if delete failed
            await silentRefresh();
        }
    };

    const handleBulkDelete = () => {
        if (selectedItems.length === 0) return;
        setDeleteConfirm({ type: 'bulk', count: selectedItems.length });
    };

    const [isBulkSeparating, setIsBulkSeparating] = useState(false);

    const handleBulkSeparate = async () => {
        if (selectedItems.length === 0 || isBulkSeparating) return;

        const filePaths = items
            .filter(item => selectedItems.includes(item.task_id))
            .map(item => item.result_files?.[0])
            .filter(path => path && !path.toLowerCase().includes('nomusic'));

        if (filePaths.length === 0) {
            toast.error("No eligible files in selection (already-separated files are skipped)");
            return;
        }

        setIsBulkSeparating(true);
        const loadingToast = toast.loading(`Queuing ${filePaths.length} file${filePaths.length !== 1 ? 's' : ''} for separation...`);
        try {
            const scanResponse = await separationAPI.scanFileList(filePaths);
            const { queue_id } = scanResponse.data;

            const batchResponse = await separationAPI.processBatch(queue_id, "both");
            const { batch_id } = batchResponse.data;

            toast.success(`Started separating ${filePaths.length} file${filePaths.length !== 1 ? 's' : ''}`, { id: loadingToast });
            setSelectedItems([]);
            onBulkSeparate?.(batch_id);
        } catch (err) {
            console.error("Failed to start bulk separation", err);
            toast.error(err.response?.data?.detail || "Failed to start bulk separation", { id: loadingToast });
        } finally {
            setIsBulkSeparating(false);
        }
    };

    const handleRename = (item) => {
        const currentName = item.result_files?.[0]?.split(/[\\/]/).pop() || '';
        const nameWithoutExt = currentName.substring(0, currentName.lastIndexOf('.')) || currentName;
        setRenameConfirm({ item, newName: nameWithoutExt });
    };

    const executeRename = async () => {
        if (!renameConfirm || !renameConfirm.newName) return;

        const loadingToast = toast.loading("Renaming file...");
        try {
            const { item, newName } = renameConfirm;
            await libraryAPI.rename(item.task_id, newName);
            toast.success(`Renamed file`, { id: loadingToast });
            setRenameConfirm(null);
            await silentRefresh();
        } catch (err) {
            console.error("Failed to rename file", err);
            toast.error(err.response?.data?.detail || "Failed to rename file", { id: loadingToast });
        }
    };

    const toggleSelect = (taskId) => {
        setSelectedItems(prev =>
            prev.includes(taskId)
                ? prev.filter(id => id !== taskId)
                : [...prev, taskId]
        );
    };

    // Single click highlights a row; Ctrl/Cmd adds or removes it; Shift selects a range from the last click
    const lastClickedRef = useRef(null);
    const selectRow = (taskId, event) => {
        if (event?.shiftKey && lastClickedRef.current) {
            const ids = paginatedItems.map(item => item.task_id);
            const a = ids.indexOf(lastClickedRef.current);
            const b = ids.indexOf(taskId);
            if (a !== -1 && b !== -1) {
                const [from, to] = a < b ? [a, b] : [b, a];
                setSelectedItems(ids.slice(from, to + 1));
                return;
            }
        }
        lastClickedRef.current = taskId;
        if (event?.ctrlKey || event?.metaKey) {
            toggleSelect(taskId);
        } else {
            setSelectedItems([taskId]);
        }
    };

    const selectAll = () => {
        if (selectedItems.length === filteredItems.length) {
            setSelectedItems([]);
        } else {
            setSelectedItems(filteredItems.map(item => item.task_id));
        }
    };

    const openFolder = async (folderName) => {
        try {
            await libraryAPI.openFolder(folderName);
        } catch (err) {
            toast.error(`Cannot open ${folderName} folder.`);
        }
    };

    // Drag & Drop handlers (Optimistic & No Screen Refresh)
    const handleDragOverFolder = (category, subfolder, e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        const folderKey = `${category}:${subfolder || 'root'}`;
        if (dragOverFolder !== folderKey) {
            setDragOverFolder(folderKey);
        }
    };

    const handleDragLeaveFolder = (e) => {
        e.preventDefault();
        setDragOverFolder(null);
    };

    const handleDropOnFolder = async (category, subfolder, e) => {
        e.preventDefault();
        setDragOverFolder(null);

        let taskIds = [];
        let filePaths = [];

        try {
            const dataStr = e.dataTransfer.getData('application/json');
            if (dataStr) {
                const parsed = JSON.parse(dataStr);
                taskIds = parsed.task_ids || [];
                filePaths = parsed.file_paths || [];
            }
        } catch (_) {}

        if (taskIds.length === 0 && filePaths.length === 0 && draggedItem) {
            taskIds = draggedItem.items.map(i => i.task_id);
            filePaths = draggedItem.items.map(i => i.result_files?.[0]).filter(Boolean);
        }

        if (taskIds.length === 0 && filePaths.length === 0) return;

        const targetSub = subfolder === '(Direct Files)' ? '' : (subfolder || '');
        const targetCat = category === 'all' ? 'download' : category;
        const targetLabel = targetSub ? targetSub : `${targetCat} (Root)`;
        const count = taskIds.length || filePaths.length;

        // 1. Instant Optimistic UI Update (Zero delay, Zero spinner)
        const previousItems = [...items];
        setItems(prev => prev.map(item => {
            const isMatch = taskIds.includes(item.task_id) || 
                (item.result_files?.[0] && filePaths.includes(item.result_files[0]));
            if (!isMatch) return item;

            const oldPath = item.result_files?.[0] || '';
            const fileName = oldPath.split(/[/\\]/).pop();
            const simulatedPath = targetSub 
                ? `${targetCat}/${targetSub}/${fileName}` 
                : `${targetCat}/${fileName}`;

            return {
                ...item,
                result_files: [simulatedPath]
            };
        }));
        setSelectedItems([]);
        setDraggedItem(null);

        // 2. Background Server Sync
        try {
            await libraryAPI.move({
                task_ids: taskIds,
                file_paths: filePaths,
                target_category: targetCat,
                target_subfolder: targetSub
            });
            toast.success(`Moved ${count} file${count !== 1 ? 's' : ''} to "${targetLabel}"`);
            await silentRefresh();
        } catch (err) {
            console.error("Failed to move files", err);
            toast.error(err.response?.data?.detail || "Failed to move files");
            // Rollback optimistic change on error
            setItems(previousItems);
        }
    };

    const handleCreateFolderSubmit = async (e) => {
        e?.preventDefault();
        const trimmed = newFolderName.trim();
        if (!trimmed) {
            toast.error("Please enter a folder name");
            return;
        }

        // Instant optimistic folder add
        setDiskFolders(prev => ({
            ...prev,
            [newFolderCategory]: Array.from(new Set([...(prev[newFolderCategory] || []), trimmed]))
        }));
        setSelectedFolder({ category: newFolderCategory, subfolder: trimmed });
        setExpandedFolders(prev => ({ ...prev, [newFolderCategory]: true }));
        setShowNewFolderModal(false);
        setNewFolderName('');

        try {
            await libraryAPI.createFolder({
                category: newFolderCategory,
                folder_name: trimmed
            });
            toast.success(`Created folder "${trimmed}"`);
            await silentRefresh();
        } catch (err) {
            console.error("Failed to create folder", err);
            toast.error(err.response?.data?.detail || "Failed to create folder");
            await silentRefresh();
        }
    };

    const totalPages = Math.max(1, Math.ceil(filteredItems.length / pageSize));
    const paginatedItems = filteredItems.slice((currentPage - 1) * pageSize, currentPage * pageSize);

    // Reset to page 1 whenever the filtered set changes shape
    useEffect(() => {
        setCurrentPage(1);
    }, [searchQuery, selectedFolder, sortBy, pageSize]);

    // Clamp current page if items were deleted and it now overshoots the page count
    useEffect(() => {
        if (currentPage > totalPages) {
            setCurrentPage(totalPages);
        }
    }, [totalPages, currentPage]);

    // Re-fetch when tab becomes active
    useEffect(() => {
        if (isActive) {
            handleRefresh();
        }

        return () => {
            if (abortControllerRef.current) {
                abortControllerRef.current.abort();
            }
            if (sizeAbortRef.current) {
                sizeAbortRef.current.abort();
            }
        };
        // `handleRefresh` is recreated every render; including it would refetch
        // on every render instead of only when the tab becomes active.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isActive]);

    // Keyboard Shortcuts
    useEffect(() => {
        const handleKeyDown = (e) => {
            if (deleteConfirm || showNewFolderModal) return;

            if (e.key === 'Escape') {
                if (selectedItems.length > 0) {
                    setSelectedItems([]);
                }
                if (contextMenu) {
                    setContextMenu(null);
                }
                if (showNewFolderModal) {
                    setShowNewFolderModal(false);
                }
            }

            if ((e.ctrlKey || e.metaKey) && e.key === 'f') {
                e.preventDefault();
                searchInputRef.current?.focus();
            }
        };

        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [selectedItems, contextMenu, deleteConfirm, showNewFolderModal]);

    const toggleFolderExpand = (category, e) => {
        e.stopPropagation();
        setExpandedFolders(prev => ({
            ...prev,
            [category]: !prev[category]
        }));
    };

    return (
        <div className="flex gap-4 items-start w-full">
            {/* Collapsible Folder Sidebar */}
            <LibraryFolderSidebar
                sidebarOpen={sidebarOpen}
                setSidebarOpen={setSidebarOpen}
                setShowNewFolderModal={setShowNewFolderModal}
                selectedFolder={selectedFolder}
                setSelectedFolder={setSelectedFolder}
                handleDragOverFolder={handleDragOverFolder}
                handleDragLeaveFolder={handleDragLeaveFolder}
                handleDropOnFolder={handleDropOnFolder}
                dragOverFolder={dragOverFolder}
                folderTree={folderTree}
                expandedFolders={expandedFolders}
                toggleFolderExpand={toggleFolderExpand}
            />

            {/* Main Content Area */}
            <div className="flex-1 min-w-0 space-y-4">
                <LibraryToolbar
                    sidebarOpen={sidebarOpen}
                    setSidebarOpen={setSidebarOpen}
                    selectedFolder={selectedFolder}
                    setSelectedFolder={setSelectedFolder}
                    filteredItemsCount={filteredItems.length}
                    isRefreshing={isRefreshing}
                    handleRefresh={handleRefresh}
                    openFolder={openFolder}
                    searchInputRef={searchInputRef}
                    searchQuery={searchQuery}
                    setSearchQuery={setSearchQuery}
                    sortBy={sortBy}
                    setSortBy={setSortBy}
                    selectedItems={selectedItems}
                    filteredItems={filteredItems}
                    selectAll={selectAll}
                    handleBulkSeparate={handleBulkSeparate}
                    isBulkSeparating={isBulkSeparating}
                    handleBulkDelete={handleBulkDelete}
                />

                <LibraryTable
                    isLoading={isLoading}
                    items={items}
                    filteredItems={filteredItems}
                    selectedFolder={selectedFolder}
                    selectedItems={selectedItems}
                    selectAll={selectAll}
                    paginatedItems={paginatedItems}
                    currentTrack={currentTrack}
                    isPlaying={isPlaying}
                    toggleSelect={toggleSelect}
                    selectRow={selectRow}
                    setDraggedItem={setDraggedItem}
                    setDragOverFolder={setDragOverFolder}
                    handlePlayInBrowser={handlePlayInBrowser}
                    handleContextMenu={handleContextMenu}
                    getFolderInfo={getFolderInfo}
                    isVideoItem={isVideoItem}
                    openSourceLink={openSourceLink}
                    onSeparate={onSeparate}
                    onAnalyze={onAnalyze}
                    handleDelete={handleDelete}
                    currentPage={currentPage}
                    setCurrentPage={setCurrentPage}
                    totalPages={totalPages}
                    pageSize={pageSize}
                    setPageSize={setPageSize}
                />
            </div>

            {/* Modals & Context Menu */}
            <VideoPreviewModal
                videoPreview={videoPreview}
                setVideoPreview={setVideoPreview}
            />

            <DeleteConfirmModal
                deleteConfirm={deleteConfirm}
                setDeleteConfirm={setDeleteConfirm}
                executeBulkDelete={executeBulkDelete}
                executeDelete={executeDelete}
            />

            <RenameModal
                renameConfirm={renameConfirm}
                setRenameConfirm={setRenameConfirm}
                executeRename={executeRename}
            />

            <LibraryContextMenu
                contextMenu={contextMenu}
                setContextMenu={setContextMenu}
                handlePlayInBrowser={handlePlayInBrowser}
                isVideoItem={isVideoItem}
                openSourceLink={openSourceLink}
                handleRename={handleRename}
                onSeparate={onSeparate}
                onAnalyze={onAnalyze}
                onSendToStudio={onSendToStudio}
                handleDelete={handleDelete}
            />

            <CreateFolderModal
                showNewFolderModal={showNewFolderModal}
                setShowNewFolderModal={setShowNewFolderModal}
                newFolderName={newFolderName}
                setNewFolderName={setNewFolderName}
                newFolderCategory={newFolderCategory}
                setNewFolderCategory={setNewFolderCategory}
                handleCreateFolderSubmit={handleCreateFolderSubmit}
            />
        </div>
    );
};

export default memo(LibraryTab);
