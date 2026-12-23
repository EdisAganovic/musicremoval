import { useState, useEffect, useRef, useMemo, memo } from 'react';
import { createPortal } from 'react-dom';
import axios from 'axios';
import { toast } from 'react-hot-toast';
import { libraryAPI, separationAPI, downloadAPI } from '../api/index.js';
import { BACKEND_URL } from '../config';
import { useAudioPlayer } from '../contexts/AudioPlayerContext';

import { ROFORMER_NAMES } from './library/libraryConstants.js';
import { LibraryFolderSidebar } from './library/LibraryFolderSidebar.jsx';
import { LibraryToolbar } from './library/LibraryToolbar.jsx';
import { LibraryTable } from './library/LibraryTable.jsx';
import { LibraryBulkBar } from './library/LibraryBulkBar.jsx';
import { LibraryBulkRenameModal } from './library/LibraryBulkRenameModal.jsx';
import { loadTags, saveTags } from './library/libraryTags.js';
import { loadView, saveView, normalizePath, baseName, stripExt, parseDuration, isVideoLike } from './library/libraryUtils.js';
import { LibraryContextMenu } from './library/LibraryContextMenu.jsx';
import { VideoPreviewModal, DeleteConfirmModal, RenameModal, CreateFolderModal } from './library/LibraryModals.jsx';
import { useLanguage } from '../i18n/LanguageContext';


const LibraryTab = ({ onSeparate, onBulkSeparate, onAnalyze, onSendToStudio, onOpenProject, isActive }) => {
    const { t } = useLanguage();
    // The last view (folder, sort, filter, search) is remembered across reloads
    const [savedView] = useState(() => loadView());
    const [items, setItems] = useState([]);
    const [searchQuery, setSearchQuery] = useState(savedView.searchQuery || '');
    const [selectedItems, setSelectedItems] = useState([]);
    const [sortBy, setSortBy] = useState(savedView.sortBy || 'date');
    const [typeFilter, setTypeFilter] = useState(savedView.typeFilter || 'all');
    const [tagFilter, setTagFilter] = useState(null);
    const [tagsMap, setTagsMap] = useState(loadTags);
    const [bulkRenameOpen, setBulkRenameOpen] = useState(false);
    const updateTags = (mutate) => {
        setTagsMap((prev) => {
            const next = mutate({ ...prev });
            Object.keys(next).forEach((k) => { if (!next[k]?.length) delete next[k]; });
            saveTags(next);
            return next;
        });
    };
    const [selectedFolder, setSelectedFolder] = useState(savedView.selectedFolder || { category: 'all', subfolder: null });
    const [sidebarOpen, setSidebarOpen] = useState(savedView.sidebarOpen ?? (typeof window === 'undefined' || window.innerWidth >= 1100));
    const [projects, setProjects] = useState([]);
    const [dupData, setDupData] = useState({ groups: [], reclaimable_bytes: 0 });
    const [compact, setCompact] = useState(false);
    const [isFileDropActive, setIsFileDropActive] = useState(false);
    const mainRef = useRef(null);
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
                subfolders: Object.entries(downloadMap).sort(([a], [b]) => a.localeCompare(b))
            },
            nomusic: {
                total: totalNomusic,
                directCount: nomusicMap['(Direct Files)'] || 0,
                subfolders: Object.entries(nomusicMap).sort(([a], [b]) => a.localeCompare(b))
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

    // Which Studio project (if any) was made from a file, and whether it was separated
    const processInfo = useMemo(() => {
        const map = new Map();
        items.forEach((item) => {
            const path = item.result_files?.[0] || '';
            const base = baseName(path).toLowerCase();
            const stem = stripExt(base);
            const project = projects.find((p) => {
                const sn = (p.source_name || '').toLowerCase();
                if (!sn) return false;
                return sn === base || sn.startsWith(base + '.') || stripExt(sn) === stem || (p.source_path && normalizePath(p.source_path) === normalizePath(path));
            });
            const inNomusic = normalizePath(path).includes('/nomusic/');
            map.set(item.task_id, {
                project: project || null,
                separated: Boolean(item.model) || inNomusic,
            });
        });
        return map;
    }, [items, projects]);

    // Identical files: path -> how many copies exist
    const dupMap = useMemo(() => {
        const map = new Map();
        dupData.groups.forEach((g) => g.paths.forEach((p) => map.set(normalizePath(p), g.paths.length)));
        return map;
    }, [dupData]);

    // Files in the selected folder that match the search box
    const scopeItems = useMemo(() => {
        const query = searchQuery.toLowerCase();
        return items.filter(item => {
            const normalizedPath = normalizePath(item.result_files?.[0]);
            const { category, subfolder } = getFolderInfo(item);
            if (selectedFolder.category !== 'all' && category !== selectedFolder.category) return false;
            if (selectedFolder.subfolder === null) {
                if (subfolder !== '(Direct Files)') return false;
            } else if (subfolder !== selectedFolder.subfolder) {
                return false;
            }
            return normalizedPath.includes(query) || (item.title || '').toLowerCase().includes(query) || (item.filename || '').toLowerCase().includes(query);
        });
    }, [items, selectedFolder, searchQuery]);

    const matchesType = (item, type) => {
        const info = processInfo.get(item.task_id);
        switch (type) {
            case 'video': return isVideoLike(item);
            case 'audio': return !isVideoLike(item);
            case 'processed': return Boolean(info?.project || info?.separated);
            case 'unprocessed': return !info?.project && !info?.separated;
            case 'duplicates': return dupMap.has(normalizePath(item.result_files?.[0]));
            case 'missing': return Boolean(item.missing);
            case 'recent': {
                const made = item.created_at > 1e12 ? item.created_at / 1000 : item.created_at;
                return item.format === 'separation' && made > Date.now() / 1000 - 7 * 86400;
            }
            default: return true;
        }
    };

    const typeCounts = useMemo(() => {
        const counts = { all: scopeItems.length };
        ['video', 'audio', 'processed', 'unprocessed', 'duplicates', 'recent', 'missing'].forEach((t) => {
            counts[t] = scopeItems.filter((i) => matchesType(i, t)).length;
        });
        return counts;
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [scopeItems, processInfo, dupMap]);

    const filteredItems = useMemo(() => {
        const list = scopeItems.filter((i) => matchesType(i, typeFilter) && (!tagFilter || tagsMap[i.task_id]?.includes(tagFilter)));
        const nameOf = (i) => baseName(i.result_files?.[0]).toLowerCase();
        return list.sort((a, b) => {
            switch (sortBy) {
                case 'date_asc': return (a.created_at || 0) - (b.created_at || 0);
                case 'name': return nameOf(a).localeCompare(nameOf(b), undefined, { numeric: true });
                case 'size': return (b.size_bytes || 0) - (a.size_bytes || 0);
                case 'duration': return parseDuration(b.metadata?.duration) - parseDuration(a.metadata?.duration);
                default:
                    return (b.created_at || 0) - (a.created_at || 0);
            }
        });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [scopeItems, typeFilter, tagFilter, tagsMap, sortBy, processInfo, dupMap]);

    // The Quick Jump palette (Ctrl+K) can set filters and search from outside
    useEffect(() => {
        const onIntent = (e) => {
            const d = e.detail || {};
            if (d.typeFilter) setTypeFilter(d.typeFilter);
            if (d.search !== undefined) setSearchQuery(d.search);
            setTagFilter(null);
        };
        window.addEventListener('library:intent', onIntent);
        return () => window.removeEventListener('library:intent', onIntent);
    }, []);

    const tagList = useMemo(() => {
        const counts = {};
        items.forEach((i) => (tagsMap[i.task_id] || []).forEach((t) => { counts[t] = (counts[t] || 0) + 1; }));
        return Object.entries(counts).map(([tag, count]) => ({ tag, count })).sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
    }, [items, tagsMap]);

    // Pagination
    const [currentPage, setCurrentPage] = useState(1);
    const [pageSize, setPageSize] = useState(savedView.pageSize || 50);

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
    const { playTrack, currentTrack, isPlaying, togglePlay } = useAudioPlayer();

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
            toast.error(t('lib.toast.noSourceLinkSaved'));
            return;
        }
        window.open(sourceUrl, '_blank', 'noopener,noreferrer');
    };

    const redownload = async (item) => {
        const sourceUrl = item?.source_url || item?.url;
        if (!sourceUrl) {
            toast.error(t('lib.toast.noLinkSaved'));
            return;
        }
        try {
            const res = await downloadAPI.start(sourceUrl, item.format === 'video' ? 'video' : 'audio', undefined, undefined, true);
            if (res?.data?.status === 'already_downloaded') {
                toast(t('lib.toast.redownloadStarted'));
            } else {
                toast.success(t('lib.toast.redownloadStarted'));
            }
        } catch {
            toast.error(t('lib.toast.redownloadFailed'));
        }
    };

    const handlePlayInBrowser = (item) => {
        const filePath = getItemPath(item);
        if (!filePath) {
            console.warn("[Library] Cannot play item - missing file path:", item);
            toast.error(t('lib.toast.pathNotAvail'));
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
        toast.success(t('lib.toast.loadingTrack', { name: fileName }));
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
        const controller = new AbortController();
        abortControllerRef.current = controller;

        try {
            const [libRes, foldRes, projRes] = await Promise.allSettled([
                libraryAPI.get({ signal: controller.signal }),
                libraryAPI.getFolders({ signal: controller.signal }),
                libraryAPI.getProjectsIndex({ signal: controller.signal })
            ]);
            if (controller.signal.aborted) return;
            if (projRes.status === 'fulfilled') setProjects(projRes.value?.data?.projects || []);

            if (libRes.status === 'fulfilled' && libRes.value?.data) {
                setItems(Array.isArray(libRes.value.data) ? libRes.value.data : []);
            }
            if (foldRes.status === 'fulfilled' && foldRes.value?.data) {
                setDiskFolders(foldRes.value.data);
            }
        } catch (err) {
            if (err.name === 'AbortError' || err.name === 'CanceledError') {
                return;
            }
            console.error("Failed to fetch library", err);
        } finally {
            if (abortControllerRef.current === controller) {
                setIsLoading(false);
                setIsRefreshing(false);
            }
        }
    };

    const silentRefresh = async () => {
        try {
            const [libRes, foldRes, projRes] = await Promise.allSettled([
                libraryAPI.get(),
                libraryAPI.getFolders(),
                libraryAPI.getProjectsIndex()
            ]);
            if (projRes.status === 'fulfilled') setProjects(projRes.value?.data?.projects || []);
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
        fetchDuplicates();
        await Promise.all([fetchLibrary(), fetchFolderSizes()]);
    };

    // Identical-file scan runs in the background; it never blocks the list
    const fetchDuplicates = async () => {
        try {
            const res = await libraryAPI.getDuplicates();
            setDupData({ groups: res.data?.groups || [], reclaimable_bytes: res.data?.reclaimable_bytes || 0 });
        } catch (_) { /* optional feature */ }
    };

    const executeDelete = async (taskId, filePath) => {
        try {
            // Optimistically remove from UI immediately
            setItems(prev => prev.filter(item => item.task_id !== taskId && item.result_files?.[0] !== filePath));

            await libraryAPI.delete(taskId, filePath);

            // Show success toast with undo
            const fileName = filePath?.split(/[\\/]/).pop() || 'File';
            toast.success(t('lib.toast.deletedSingle', { name: fileName }));
            await silentRefresh();
        } catch (err) {
            console.error("Failed to delete file", err);
            toast.error(t('lib.toast.deleteSingleErr'));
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
            toast.success(t('lib.toast.deletedBulk', { count: deletedItems.length, plural: deletedItems.length !== 1 ? 's' : '' }));

            // If current filter has no files left, switch to "All Files"
            if (filteredItems.length === selectedItems.length) {
                setSelectedFolder({ category: 'all', subfolder: null });
            }
            await silentRefresh();
        } catch (err) {
            console.error("Failed to bulk delete", err);
            toast.error(t('lib.toast.deleteBulkErr'));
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
            toast.error(t('lib.toast.noEligibleSep'));
            return;
        }

        setIsBulkSeparating(true);
        const loadingToast = toast.loading(t('lib.toast.queuingSep', { count: filePaths.length, plural: filePaths.length !== 1 ? 's' : '' }));
        try {
            const scanResponse = await separationAPI.scanFileList(filePaths);
            const { queue_id } = scanResponse.data;

            const batchResponse = await separationAPI.processBatch(queue_id, "both");
            const { batch_id } = batchResponse.data;

            toast.success(t('lib.toast.startedSep', { count: filePaths.length, plural: filePaths.length !== 1 ? 's' : '' }), { id: loadingToast });
            setSelectedItems([]);
            onBulkSeparate?.(batch_id);
        } catch (err) {
            console.error("Failed to start bulk separation", err);
            toast.error(err.response?.data?.detail || t('lib.toast.bulkSepErr'), { id: loadingToast });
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

        const loadingToast = toast.loading(t('lib.toast.renaming'));
        try {
            const { item, newName } = renameConfirm;
            const res = await libraryAPI.rename(item.task_id, newName);
            const newId = res.data?.new_task_id;
            if (newId) updateTags((tg) => { if (tg[item.task_id]) { tg[newId] = tg[item.task_id]; delete tg[item.task_id]; } return tg; });
            toast.success(t('lib.toast.renamed'), { id: loadingToast });
            setRenameConfirm(null);
            await silentRefresh();
        } catch (err) {
            console.error("Failed to rename file", err);
            toast.error(err.response?.data?.detail || t('lib.toast.renameErr'), { id: loadingToast });
        }
    };

    const executeBulkRename = async (changes) => {
        const loadingToast = toast.loading(t('lib.toast.renamingBulk', { count: changes.length }));
        let done = 0;
        const moved = {};
        for (const { item, newName } of changes) {
            try {
                const res = await libraryAPI.rename(item.task_id, newName);
                if (res.data?.new_task_id) moved[item.task_id] = res.data.new_task_id;
                done += 1;
            } catch (err) {
                console.error("Bulk rename failed for", item.task_id, err);
            }
        }
        // Tags follow the file to its new id
        updateTags((t) => {
            Object.entries(moved).forEach(([from, to]) => { if (t[from]) { t[to] = t[from]; delete t[from]; } });
            return t;
        });
        setBulkRenameOpen(false);
        setSelectedItems([]);
        if (done === changes.length) toast.success(t('lib.toast.renamedBulk', { count: done }), { id: loadingToast });
        else toast.error(t('lib.toast.renamedPartial', { done, total: changes.length }), { id: loadingToast });
        await silentRefresh();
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
            toast.error(t('lib.toast.cannotOpenNamedFolder', { name: folderName }));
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
            toast.success(t('lib.toast.movedFiles', { count, plural: count !== 1 ? 's' : '', target: targetLabel }));
            await silentRefresh();
        } catch (err) {
            console.error("Failed to move files", err);
            toast.error(err.response?.data?.detail || t('lib.toast.moveErr'));
            // Rollback optimistic change on error
            setItems(previousItems);
        }
    };

    const handleCreateFolderSubmit = async (e) => {
        e?.preventDefault();
        const trimmed = newFolderName.trim();
        if (!trimmed) {
            toast.error(t('lib.toast.enterFolderName'));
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
            toast.success(t('lib.toast.createdFolder', { name: trimmed }));
            await silentRefresh();
        } catch (err) {
            console.error("Failed to create folder", err);
            toast.error(err.response?.data?.detail || t('lib.toast.createFolderErr'));
            await silentRefresh();
        }
    };

    const totalPages = Math.max(1, Math.ceil(filteredItems.length / pageSize));
    const paginatedItems = filteredItems.slice((currentPage - 1) * pageSize, currentPage * pageSize);

    // Reset to page 1 whenever the filtered set changes shape
    useEffect(() => {
        setCurrentPage(1);
    }, [searchQuery, selectedFolder, sortBy, pageSize, typeFilter]);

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

    // Remember the view
    useEffect(() => {
        saveView({ selectedFolder, sortBy, typeFilter, searchQuery, sidebarOpen, pageSize });
    }, [selectedFolder, sortBy, typeFilter, searchQuery, sidebarOpen, pageSize]);

    // Narrow layout when the table area is small (not the window): hides secondary columns
    useEffect(() => {
        const el = mainRef.current;
        if (!el || typeof ResizeObserver === 'undefined') return undefined;
        const ro = new ResizeObserver(([entry]) => setCompact(entry.contentRect.width < 760));
        ro.observe(el);
        return () => ro.disconnect();
    }, []);

    // Bulk helpers
    const selectedObjects = items.filter((i) => selectedItems.includes(i.task_id));

    const moveTargets = useMemo(() => {
        const list = [];
        ['download', 'nomusic'].forEach((cat) => {
            const label = cat === 'download' ? 'Download' : 'NoMusic';
            list.push({ value: `${cat}::`, label: `${label} (root)` });
            (folderTree[cat].subfolders || [])
                .filter(([name]) => name !== '(Direct Files)')
                .forEach(([name]) => list.push({ value: `${cat}::${name}`, label: `${label} / ${name}` }));
        });
        return list;
    }, [folderTree]);

    const handleBulkMove = (value) => {
        const [category, sub] = value.split('::');
        const payload = JSON.stringify({
            task_ids: selectedObjects.map((i) => i.task_id),
            file_paths: selectedObjects.map((i) => i.result_files?.[0]).filter(Boolean),
        });
        handleDropOnFolder(category, sub, { preventDefault() {}, dataTransfer: { getData: () => payload } });
    };

    const openInStudio = (item) => {
        const info = processInfo.get(item.task_id);
        if (info?.project && onOpenProject) {
            onOpenProject(info.project.id);
            return;
        }
        const path = getItemPath(item);
        if (path) onSendToStudio?.(path);
    };

    // Files dragged in from Explorer are copied into the current download folder
    const importDroppedFiles = async (fileList) => {
        const files = Array.from(fileList || []);
        if (files.length === 0) return;
        const target = selectedFolder.category === 'nomusic' ? '' : (selectedFolder.subfolder || '');
        const loading = toast.loading(t('lib.toast.importing', { count: files.length, plural: files.length !== 1 ? 's' : '' }));
        try {
            const res = await libraryAPI.importFiles(files, target);
            const saved = res.data?.saved?.length || 0;
            const skipped = res.data?.skipped?.length || 0;
            toast.success(`${t('lib.toast.imported', { saved, plural: saved !== 1 ? 's' : '' })}${skipped ? t('lib.toast.importedSkipped', { skipped }) : ''}`, { id: loading });
            await handleRefresh();
        } catch (err) {
            toast.error(err.response?.data?.detail || t('lib.toast.importFailed'), { id: loading });
        }
    };

    // Keyboard: arrows move, Enter/Space play, Del deletes, Ctrl+A selects all, Esc clears
    useEffect(() => {
        const handleKeyDown = (e) => {
            if (!isActive || deleteConfirm || showNewFolderModal || videoPreview || renameConfirm || bulkRenameOpen) return;
            const tag = e.target?.tagName;
            const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target?.isContentEditable;

            if (e.key === 'Escape') {
                if (selectedItems.length > 0) setSelectedItems([]);
                if (contextMenu) setContextMenu(null);
                return;
            }

            if ((e.ctrlKey || e.metaKey) && e.key === 'f') {
                e.preventDefault();
                searchInputRef.current?.focus();
                return;
            }
            if (typing || e.altKey) return;

            if ((e.ctrlKey || e.metaKey) && (e.key === 'a' || e.key === 'A')) {
                e.preventDefault();
                setSelectedItems(filteredItems.map((i) => i.task_id));
                return;
            }
            if (e.ctrlKey || e.metaKey) return;

            const ids = paginatedItems.map((i) => i.task_id);
            const focusId = selectedItems.length ? selectedItems[selectedItems.length - 1] : null;

            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                if (ids.length === 0) return;
                e.preventDefault();
                const cur = focusId ? ids.indexOf(focusId) : -1;
                const next = Math.max(0, Math.min(ids.length - 1, cur + (e.key === 'ArrowDown' ? 1 : -1)));
                const nextId = ids[next];
                if (e.shiftKey && lastClickedRef.current) {
                    const a = ids.indexOf(lastClickedRef.current);
                    const [from, to] = a < next ? [a, next] : [next, a];
                    setSelectedItems(ids.slice(from, to + 1));
                } else {
                    lastClickedRef.current = nextId;
                    setSelectedItems([nextId]);
                }
                requestAnimationFrame(() =>
                    document.querySelector(`[data-task-id="${nextId}"]`)?.scrollIntoView({ block: 'nearest' })
                );
                return;
            }

            const focused = focusId ? items.find((i) => i.task_id === focusId) : null;
            if ((e.key === 'Enter' || e.key === ' ') && focused) {
                e.preventDefault();
                const same = currentTrack?.path === getItemPath(focused);
                if (e.key === ' ' && same && !isVideoLike(focused)) togglePlay?.();
                else handlePlayInBrowser(focused);
                return;
            }
            if ((e.key === 'Delete' || e.key === 'Backspace') && selectedItems.length > 0) {
                e.preventDefault();
                if (selectedItems.length === 1) {
                    const only = items.find((i) => i.task_id === selectedItems[0]);
                    if (only) handleDelete(only.task_id, only.result_files?.[0]);
                } else {
                    handleBulkDelete();
                }
            }
        };

        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isActive, selectedItems, contextMenu, deleteConfirm, showNewFolderModal, videoPreview, renameConfirm, filteredItems, paginatedItems, items, currentTrack]);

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
            <div
                ref={mainRef}
                className={`flex-1 min-w-0 space-y-4 rounded-2xl transition ${isFileDropActive ? 'ring-2 ring-primary-400/70 ring-offset-4 ring-offset-dark-950' : ''}`}
                onDragOver={(e) => {
                    if (e.dataTransfer?.types?.includes('Files')) {
                        e.preventDefault();
                        setIsFileDropActive(true);
                    }
                }}
                onDragLeave={(e) => {
                    if (!e.currentTarget.contains(e.relatedTarget)) setIsFileDropActive(false);
                }}
                onDrop={(e) => {
                    if (e.dataTransfer?.files?.length) {
                        e.preventDefault();
                        setIsFileDropActive(false);
                        importDroppedFiles(e.dataTransfer.files);
                    }
                }}
            >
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
                    typeFilter={typeFilter}
                    setTypeFilter={setTypeFilter}
                    typeCounts={typeCounts}
                    tagList={tagList}
                    tagFilter={tagFilter}
                    setTagFilter={setTagFilter}
                    reclaimableBytes={dupData.reclaimable_bytes}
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
                    onRedownload={redownload}
                    tagsMap={tagsMap}
                    onSeparate={onSeparate}
                    onAnalyze={onAnalyze}
                    handleDelete={handleDelete}
                    currentPage={currentPage}
                    setCurrentPage={setCurrentPage}
                    totalPages={totalPages}
                    pageSize={pageSize}
                    setPageSize={setPageSize}
                    compact={compact}
                    processInfo={processInfo}
                    dupMap={dupMap}
                    openInStudio={openInStudio}
                    openProject={onOpenProject}
                    typeFilter={typeFilter}
                    clearFilters={() => { setTypeFilter('all'); setSearchQuery(''); }}
                />

                <LibraryBulkBar
                    count={selectedItems.length}
                    moveTargets={moveTargets}
                    onMove={handleBulkMove}
                    onSeparate={handleBulkSeparate}
                    isSeparating={isBulkSeparating}
                    onOpenInStudio={() => selectedObjects[0] && openInStudio(selectedObjects[0])}
                    onDelete={handleBulkDelete}
                    onClear={() => setSelectedItems([])}
                    onRename={() => setBulkRenameOpen(true)}
                    onAddTag={(tag) => updateTags((t) => { selectedItems.forEach((id) => { t[id] = Array.from(new Set([...(t[id] || []), tag])); }); return t; })}
                    onRemoveTag={(tag) => updateTags((t) => { selectedItems.forEach((id) => { if (t[id]) t[id] = t[id].filter((x) => x !== tag); }); return t; })}
                    selectedTags={Array.from(new Set(selectedItems.flatMap((id) => tagsMap[id] || [])))}
                    knownTags={tagList.map((x) => x.tag)}
                />

                {bulkRenameOpen && (
                    <LibraryBulkRenameModal
                        items={selectedObjects}
                        onClose={() => setBulkRenameOpen(false)}
                        onApply={executeBulkRename}
                    />
                )}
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
