/**
 * APP.JSX - Main Application Component
 * 
 * ROLE: Root component that manages tab navigation and layout
 * 
 * STRUCTURE:
 *   - Header: Logo, title, notification bell
 *   - Tab Navigation: Pill-style animated tabs (Separation, Downloader, Library)
 *   - Content Area: Animated tab content with framer-motion transitions
 *   - Footer: Status indicators (API ready, Deno active, version)
 * 
 * STATE:
 *   - activeTab: Current tab ('separation' | 'downloader' | 'library')
 *   - libraryFileToSeparate: File path passed from Library tab for separation
 * 
 * FEATURES:
 *   - Glassmorphism design with gradient backgrounds
 *   - Framer Motion animations for tab transitions
 *   - Persistent tab state (components don't unmount on switch)
 *   - Notification bell integration
 *   - Deno status indicator with click-to-check
 * 
 * DEPENDENCIES:
 *   - framer-motion: Animation library
 *   - lucide-react: Icon components
 *   - ./components/*: Tab content components
 *   - ./contexts/NotificationContext: Notification state
 */
import { lazy, Suspense, useState, useEffect, useMemo, useRef } from 'react';
import SeparationTab from './components/SeparationTab';
import DownloaderTab from './components/DownloaderTab';
import LibraryTab from './components/LibraryTab';
import MusicAnalyzerTab from './components/MusicAnalyzerTab';
import NotificationBell from './components/NotificationBell';
import ErrorBoundary from './components/ErrorBoundary';
import DiagnosticsPanel from './components/DiagnosticsPanel';
import { NotificationProvider } from './contexts/NotificationContext';
import { AudioPlayerProvider } from './contexts/AudioPlayerContext';
import { LiveEventsProvider, useLiveEvents } from './contexts/LiveEventsContext';
import AudioPlayer from './components/AudioPlayer';
import GlobalJobTray from './components/GlobalJobTray';
import CommandPalette from './components/CommandPalette';
import { APP_VERSION, APP_NAME, BACKEND_URL } from './config';
import { motion, AnimatePresence } from 'framer-motion';
import { AudioLines, Download, Music, Library, Terminal, X, Trash2, Cpu, Info, AlertCircle, Activity, Sliders, Sparkles, Zap, Gauge, Loader2, PanelLeftClose, PanelLeftOpen, Search, Languages } from 'lucide-react';
import axios from 'axios';
import toast, { Toaster } from 'react-hot-toast';
import { useSeparationAlerts } from './utils/useSeparationAlerts';
import { libraryAPI } from './api/index.js';
import { ROFORMER_MODELS } from './components/separation/separationConstants';
import { deviceKey, rebalanceSplit, toIntegerSplit } from './components/gpuSplit';
import { useLanguage } from './i18n/LanguageContext';

// Keep the editor and its styles out of the startup bundle.
const AudioStudioTab = lazy(() => import('./components/AudioStudioTab'));

const VALID_TABS = ['downloader', 'separation', 'analyzer', 'studio', 'library']; // order = sidebar order

const WORKSPACE_META = {
  separation: { labelKey: 'nav.separation.label', titleKey: 'nav.separation.title', subtitleKey: 'nav.separation.subtitle', icon: AudioLines, accent: 'text-primary-400' },
  analyzer: { labelKey: 'nav.analyzer.label', titleKey: 'nav.analyzer.title', subtitleKey: 'nav.analyzer.subtitle', icon: Sparkles, accent: 'text-amber-300' },
  studio: { labelKey: 'nav.studio.label', titleKey: 'nav.studio.title', subtitleKey: 'nav.studio.subtitle', icon: Sliders, accent: 'text-primary-400' },
  downloader: { labelKey: 'nav.downloader.label', titleKey: 'nav.downloader.title', subtitleKey: 'nav.downloader.subtitle', icon: Download, accent: 'text-amber-200' },
  library: { labelKey: 'nav.library.label', titleKey: 'nav.library.title', subtitleKey: 'nav.library.subtitle', icon: Library, accent: 'text-primary-400' },
};

const getTabFromHash = () => {
  if (typeof window === 'undefined') return 'separation';
  const raw = window.location.hash.replace(/^#\/?/, '').toLowerCase();
  return VALID_TABS.includes(raw) ? raw : 'separation';
};

// Music Analyzer needs the Antigravity CLI; without it the tab is not offered at all.
const isTabAvailable = (tab, analyzerAvailable) => tab !== 'analyzer' || analyzerAvailable === true;

function AppContent() {
  const { language, setLanguage, toggleLanguage, t } = useLanguage();
  const { connected: wsConnected, consoleLogs: wsConsoleLogs, tasks: wsTasks } = useLiveEvents();
  const [activeTab, setActiveTab] = useState(getTabFromHash);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    try {
      return localStorage.getItem('appSidebarCollapsed') === 'true';
    } catch {
      return false;
    }
  });
  const [hasOpenedStudio, setHasOpenedStudio] = useState(false);
  // null = still checking, true/false = Antigravity CLI detected or not
  const [analyzerAvailable, setAnalyzerAvailable] = useState(null);
  const visibleTabs = VALID_TABS.filter((tab) => isTabAvailable(tab, analyzerAvailable));

  useEffect(() => {
    let cancelled = false;
    axios.get(`${BACKEND_URL}/api/music-analyzer/available`)
      .then((res) => { if (!cancelled) setAnalyzerAvailable(!!res.data?.available); })
      .catch(() => { if (!cancelled) setAnalyzerAvailable(false); });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (activeTab === 'analyzer' && analyzerAvailable === false) setActiveTab('separation');
  }, [activeTab, analyzerAvailable]);

  useEffect(() => {
    if (activeTab === 'studio') setHasOpenedStudio(true);
    if (typeof window !== 'undefined') {
      const targetHash = `#/${activeTab}`;
      if (window.location.hash !== targetHash) {
        window.location.hash = targetHash;
      }
    }
  }, [activeTab]);

  useEffect(() => {
    const onHashChange = () => setActiveTab(getTabFromHash());
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const toggleSidebar = () => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('appSidebarCollapsed', String(next));
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  };
  const [libraryFileToSeparate, setLibraryFileToSeparate] = useState(null);
  const [libraryFileToAnalyze, setLibraryFileToAnalyze] = useState(null);
  const [studioFileToOpen, setStudioFileToOpen] = useState(null);
  const [studioProjectToOpen, setStudioProjectToOpen] = useState(null);
  const [bulkSeparateBatchId, setBulkSeparateBatchId] = useState(null);
  const [showConsole, setShowConsole] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showPalette, setShowPalette] = useState(false);
  useSeparationAlerts();

  const showInLibrary = (detail) => {
    setActiveTab('library');
    // Give the tab a moment to show before it reacts
    setTimeout(() => window.dispatchEvent(new CustomEvent('library:intent', { detail })), 50);
  };
  const loadPaletteItems = useMemo(() => async () => {
    const [lib, proj] = await Promise.allSettled([libraryAPI.get(), axios.get(`${BACKEND_URL}/api/project`)]);
    const items = [];
    const nameOf = (p) => String(p || '').split(/[\\/]/).pop();
    if (lib.status === 'fulfilled' && Array.isArray(lib.value.data)) {
      lib.value.data.forEach((item) => {
        const path = item.result_files?.[0];
        if (!path) return;
        const name = nameOf(path);
        items.push({ id: `file-${item.task_id}`, label: name, group: t('palette.groupFile'), icon: Library, keywords: item.title || '', run: () => showInLibrary({ search: name }) });
        if (!item.missing) {
          items.push({ id: `sep-${item.task_id}`, label: t('palette.separateLabel', { name }), group: t('palette.groupAction'), icon: AudioLines, keywords: name, run: () => { setLibraryFileToSeparate(path); setActiveTab('separation'); } });
        }
      });
    }
    if (proj.status === 'fulfilled') {
      (proj.value.data?.projects || []).forEach((p) => {
        items.push({ id: `proj-${p.id}`, label: t('palette.studioLabel', { name: p.name }), group: t('palette.groupProject'), icon: Sliders, keywords: p.source_name || '', run: () => { setStudioProjectToOpen(p.id); setActiveTab('studio'); } });
      });
    }
    return items;
  }, [t]);

  useEffect(() => {
    const onKeyDown = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setShowPalette((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
  const [consoleLogs, setConsoleLogs] = useState([]);
  const [systemInfo, setSystemInfo] = useState(null);
  const [analyzingProgress, setAnalyzingProgress] = useState({ current: 0, total: 0 });
  const [showDiagnostics, setShowDiagnostics] = useState(false);
  const consoleEndRef = useRef(null);
  const visibleConsoleLogs = useMemo(() => consoleLogs.slice(-500), [consoleLogs]);

  // Parse console logs for playlist progress
  useEffect(() => {
    if (consoleLogs.length > 0) {
      const lastLog = consoleLogs[consoleLogs.length - 1];

      // Look for "Downloading item X of Y" from yt-dlp
      if (lastLog && lastLog.message.includes('Downloading item') && lastLog.message.includes('of')) {
        const match = lastLog.message.match(/Downloading item (\d+) of (\d+)/);
        if (match) {
          setAnalyzingProgress({
            current: parseInt(match[1]),
            total: parseInt(match[2])
          });
        }
      }
      // Look for "Found X entries in playlist" message
      else if (lastLog && lastLog.message.includes('Found') && lastLog.message.includes('entries')) {
        const match = lastLog.message.match(/Found (\d+) entries/);
        if (match) {
          setAnalyzingProgress({ current: parseInt(match[1]), total: parseInt(match[1]) });
        }
      }
    }
  }, [consoleLogs]);

  const fetchConsoleLogs = async () => {
    try {
      const response = await axios.get(`${BACKEND_URL}/api/console-logs`);
      setConsoleLogs(response.data.logs || []);
    } catch (err) {
      console.error("Failed to fetch console logs", err);
    }
  };

  const [showGpuModal, setShowGpuModal] = useState(false);
  const [gpuConfig, setGpuConfig] = useState(null);
  const [loadSplit, setLoadSplit] = useState(null); // edited { device: percent }; null = unchanged
  const [savingLoadSplit, setSavingLoadSplit] = useState(false);
  const [gpuModel, setGpuModel] = useState('tiger');
  const gpuModelOptions = [{ id: 'tiger', name: 'TIGER' }, ...ROFORMER_MODELS];
  const gpuModelName = gpuModelOptions.find(model => model.id === gpuModel)?.name || gpuModel;

  const updateGpuLoadSplit = async () => {
    if (!loadSplit) return;
    setSavingLoadSplit(true);
    try {
      const response = await axios.post(`${BACKEND_URL}/api/gpu-config`, { load_split: loadSplit });
      setGpuConfig(prev => ({ ...response.data.config, load_recommendations: response.data.config?.load_recommendations || prev?.load_recommendations }));
      setLoadSplit(null);
      toast.success(t('gpu.toastSplitSaved'));
    } catch (err) {
      toast.error(err.response?.data?.detail || t('gpu.toastSplitFailed'));
    } finally {
      setSavingLoadSplit(false);
    }
  };

  const fetchGpuConfig = async () => {
    try {
      const response = await axios.get(`${BACKEND_URL}/api/gpu-config`);
      setGpuConfig(response.data);
      setLoadSplit(null);
    } catch (err) {
      console.error("Failed to fetch GPU config", err);
    }
  };

  const updateGpuBatchSize = async (device_str, batch_size) => {
    try {
      const response = await axios.post(`${BACKEND_URL}/api/gpu-config`, {
        device_str,
        model_id: gpuModel,
        batch_size: parseInt(batch_size, 10)
      });
      setGpuConfig(prev => ({ ...response.data.config, load_recommendations: response.data.config?.load_recommendations || prev?.load_recommendations }));
      toast.success(t('gpu.toastBatchUpdated', { device: device_str, batch: batch_size }));
    } catch (err) {
      console.error("Failed to update GPU batch size", err);
      toast.error(t('gpu.toastBatchFailed'));
    }
  };

  const [benchmarking, setBenchmarking] = useState(false);
  const [benchmarkDuration, setBenchmarkDuration] = useState(0);
  const [benchmarkProgress, setBenchmarkProgress] = useState(0);
  const [benchmarkStep, setBenchmarkStep] = useState("");
  const [benchmarkResults, setBenchmarkResults] = useState(null);
  const [benchmarkHistory, setBenchmarkHistory] = useState({});
  const benchmarkPollRef = useRef(null);
  const benchmarkStartingRef = useRef(false);
  const savedBenchmarks = benchmarkHistory[gpuModel] || [];
  const selectedBenchmark = benchmarkResults?.model_id === gpuModel ? benchmarkResults : savedBenchmarks[0];

  useEffect(() => {
    if (!showGpuModal && !benchmarking) return;
    let cancelled = false;
    const poll = async () => {
      if (benchmarkStartingRef.current) {
        benchmarkPollRef.current = setTimeout(poll, 1200);
        return;
      }
      try {
        const { data } = await axios.get(`${BACKEND_URL}/api/gpu-benchmark`);
        if (cancelled) return;
        setBenchmarkHistory(data.history || {});
        setBenchmarking(Boolean(data.running));
        setBenchmarkProgress(data.progress || 0);
        setBenchmarkStep(data.current_step || '');
        setBenchmarkResults(data.results || null);
        if (benchmarking && !data.running) {
          if (data.error) toast.error(t('gpu.toastBenchmarkFailed', { error: data.error }));
          else if (data.results) {
            fetchGpuConfig();
            toast.success(t('gpu.toastBenchmarkDone'));
          }
        }
        if (data.running) benchmarkPollRef.current = setTimeout(poll, 1200);
      } catch {
        if (!cancelled) benchmarkPollRef.current = setTimeout(poll, 3000);
      }
    };
    benchmarkPollRef.current = setTimeout(poll, benchmarking ? 1200 : 0);
    return () => { cancelled = true; clearTimeout(benchmarkPollRef.current); };
  }, [showGpuModal, benchmarking]);

  const applySavedBenchmark = async () => {
    try {
      const { data } = await axios.post(`${BACKEND_URL}/api/gpu-benchmark/apply`, { model_id: gpuModel });
      setGpuConfig(data.config);
      setLoadSplit(null);
      toast.success(t('gpu.toastRecsApplied', { model: gpuModelName }));
    } catch (err) {
      toast.error(err.response?.data?.detail || t('gpu.toastRecsFailed'));
    }
  };

  const runGpuBenchmark = async () => {
    if (benchmarking || benchmarkStartingRef.current) return;
    benchmarkStartingRef.current = true;
    setBenchmarking(true);
    setBenchmarkProgress(5);
    setBenchmarkStep(t('gpu.startingBenchmark'));
    setBenchmarkResults(null);

    try {
      const start = await axios.post(`${BACKEND_URL}/api/gpu-benchmark`, {
        model_id: gpuModel,
        duration: benchmarkDuration,
        apply_results: true
      });
      if (start.data.status !== 'started') toast(t('gpu.toastAlreadyRunning'));
    } catch (err) {
      setBenchmarking(false);
      toast.error(err.response?.data?.detail || t('gpu.toastStartFailed'));
    } finally {
      benchmarkStartingRef.current = false;
    }
  };

  useEffect(() => {
    fetchGpuConfig();
  }, []);

  const fetchSystemInfo = async () => {
    try {
      const response = await axios.get(`${BACKEND_URL}/api/system-info`);
      setSystemInfo(response.data);
    } catch (err) {
      console.error("Failed to fetch system info", err);
    }
  };

  const clearConsoleLogs = async () => {
    try {
      await axios.post(`${BACKEND_URL}/api/console-logs/clear`);
      setConsoleLogs([]);
    } catch (err) {
      console.error("Failed to clear console logs", err);
    }
  };

  // Sync console logs from WebSocket when connected, otherwise fall back to polling
  useEffect(() => {
    if (wsConnected && showConsole) {
      setConsoleLogs(wsConsoleLogs);
    }
  }, [wsConnected, wsConsoleLogs, showConsole]);

  // Auto-fetch logs when console is opened (fallback polling only when WebSocket is disconnected)
  useEffect(() => {
    if (!showConsole || wsConnected) return;
    fetchConsoleLogs();
    const interval = setInterval(() => {
      if (!document.hidden) {
        fetchConsoleLogs();
      }
    }, 3000);
    return () => clearInterval(interval);
  }, [showConsole, wsConnected]);

  // Auto-scroll to bottom when new logs arrive
  useEffect(() => {
    if (showConsole && consoleEndRef.current) {
      consoleEndRef.current.scrollIntoView({ block: 'end' });
    }
  }, [consoleLogs, showConsole]);

  const tabVariants = {
    hidden: { opacity: 0 },
    visible: { opacity: 1, transition: { duration: 0.15 } },
    exit: { opacity: 0, transition: { duration: 0.1 } }
  };

  const getTabPanelProps = (tab) => ({
    'aria-hidden': activeTab !== tab,
    inert: activeTab !== tab,
    style: {
      display: activeTab === tab ? 'block' : 'none',
      pointerEvents: activeTab === tab ? 'auto' : 'none'
    }
  });

  const activeWorkspace = WORKSPACE_META[activeTab] || WORKSPACE_META.separation;
  const activeTaskCount = useMemo(
    () =>
      Object.values(wsTasks || {}).filter((t) =>
        ['processing', 'pending', 'uploading', 'queued'].includes(t?.status)
      ).length,
    [wsTasks]
  );

  return (
    <div className="h-screen w-screen overflow-hidden flex flex-col bg-dark-950 text-gray-200 font-sans selection:bg-primary-500/30">
      <div className="flex-1 min-h-0 flex">
        {/* Left Navigation Rail (Desktop) */}
        <aside
          className={`hidden md:flex flex-col shrink-0 border-r border-white/10 bg-dark-900/80 backdrop-blur-xl transition-all duration-200 ${
            sidebarCollapsed ? 'w-[72px]' : 'w-60'
          }`}
        >
          {/* Brand Header */}
          <div className={`h-14 shrink-0 flex items-center border-b border-white/10 px-3 ${sidebarCollapsed ? 'justify-center' : 'justify-between'}`}>
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="relative p-2 bg-dark-800 rounded-xl ring-1 ring-white/10 shadow-lg shrink-0">
                <AudioLines className="w-5 h-5 text-primary-400" />
              </div>
              {!sidebarCollapsed && (
                <div className="min-w-0">
                  <h1 className="text-sm font-bold tracking-tight text-white truncate">
                    <span className="bg-clip-text text-transparent bg-gradient-to-r from-amber-200 to-primary-400">
                      {t('app.brandTitle')}
                    </span>{' '}
                    <span className="text-gray-400 font-light">{t('app.brandPro')}</span>
                  </h1>
                  <p className="text-[10px] text-gray-500 font-mono tabular-nums">v{APP_VERSION}</p>
                </div>
              )}
            </div>
            {!sidebarCollapsed && (
              <button
                onClick={toggleSidebar}
                className="p-1.5 rounded-lg text-gray-400 hover:text-white hover:bg-white/5 transition-colors"
                title={t('app.collapseSidebar')}
                aria-label={t('app.collapseSidebar')}
              >
                <PanelLeftClose className="w-4 h-4" />
              </button>
            )}
          </div>

          {/* Workspace Nav Items */}
          <nav className="flex-1 overflow-y-auto p-2.5 space-y-1">
            {visibleTabs.map((tab) => {
              const meta = WORKSPACE_META[tab];
              const Icon = meta.icon;
              const isActive = activeTab === tab;
              const label = t(meta.labelKey);
              return (
                <button
                  key={tab}
                  onClick={() => setActiveTab(tab)}
                  title={sidebarCollapsed ? label : undefined}
                  className={`w-full relative flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-semibold transition-all ${
                    sidebarCollapsed ? 'justify-center' : ''
                  } ${
                    isActive
                      ? 'bg-gradient-to-r from-primary-600/25 to-primary-500/10 text-white border border-primary-500/30 shadow-sm'
                      : 'text-gray-400 hover:text-white hover:bg-white/5 border border-transparent'
                  }`}
                >
                  <Icon className={`w-4 h-4 shrink-0 ${isActive ? meta.accent : ''}`} />
                  {!sidebarCollapsed && <span className="truncate">{label}</span>}
                  {tab === 'separation' && activeTaskCount > 0 && (
                    <span
                      className={`${
                        sidebarCollapsed ? 'absolute top-1.5 right-1.5 w-2 h-2 p-0' : 'ml-auto px-1.5 py-0.5 text-[10px]'
                      } rounded-full bg-emerald-500 text-white font-bold`}
                    >
                      {sidebarCollapsed ? '' : activeTaskCount}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          {/* Bottom Utility Actions */}
          <div className="shrink-0 border-t border-white/10 p-2.5 space-y-1">
            {sidebarCollapsed && (
              <button
                onClick={toggleSidebar}
                className="w-full flex items-center justify-center p-2.5 rounded-xl text-gray-400 hover:text-white hover:bg-white/5 transition-colors"
                title={t('app.expandSidebar')}
                aria-label={t('app.expandSidebar')}
              >
                <PanelLeftOpen className="w-4 h-4" />
              </button>
            )}

            {/* Language Switcher */}
            {sidebarCollapsed ? (
              <button
                onClick={toggleLanguage}
                title={language === 'en' ? t('lang.switchToBs') : t('lang.switchToEn')}
                aria-label={language === 'en' ? t('lang.switchToBs') : t('lang.switchToEn')}
                className="w-full flex items-center justify-center p-2 rounded-xl text-xs font-bold text-gray-300 hover:text-white hover:bg-white/5 transition-all"
              >
                <span className="px-1.5 py-0.5 rounded bg-primary-500/20 border border-primary-500/30 text-primary-300 font-mono text-[10px]">
                  {language.toUpperCase()}
                </span>
              </button>
            ) : (
              <div className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl bg-dark-800/60 border border-white/5">
                <div className="flex items-center gap-2 min-w-0">
                  <Languages className="w-4 h-4 text-primary-400 shrink-0" />
                  <span className="text-xs font-semibold text-gray-300 truncate">{t('lang.label')}</span>
                </div>
                <div className="flex items-center rounded-lg bg-dark-900 p-0.5 border border-white/10 shrink-0">
                  <button
                    type="button"
                    onClick={() => setLanguage('en')}
                    title={t('lang.en')}
                    className={`px-2 py-0.5 rounded-md text-[11px] font-bold transition-all ${
                      language === 'en'
                        ? 'bg-primary-500 text-dark-950 shadow-sm'
                        : 'text-gray-400 hover:text-white'
                    }`}
                  >
                    EN
                  </button>
                  <button
                    type="button"
                    onClick={() => setLanguage('bs')}
                    title={t('lang.bs')}
                    className={`px-2 py-0.5 rounded-md text-[11px] font-bold transition-all ${
                      language === 'bs'
                        ? 'bg-primary-500 text-dark-950 shadow-sm'
                        : 'text-gray-400 hover:text-white'
                    }`}
                  >
                    BS
                  </button>
                </div>
              </div>
            )}

            <button
              onClick={() => {
                fetchGpuConfig();
                setShowGpuModal(true);
              }}
              title={t('sidebar.batchBenchmarkTitle')}
              className={`w-full flex items-center gap-3 px-3 py-2 rounded-xl text-xs font-semibold text-gray-300 hover:text-emerald-400 hover:bg-white/5 transition-all ${
                sidebarCollapsed ? 'justify-center' : ''
              }`}
            >
              <Cpu className="w-4 h-4 shrink-0" />
              {!sidebarCollapsed && <span className="truncate">{t('sidebar.batchBenchmark')}</span>}
            </button>

            <button
              onClick={() => {
                setShowSettings(true);
                fetchSystemInfo();
              }}
              title={t('sidebar.systemDiagnosticsTitle')}
              className={`w-full flex items-center gap-3 px-3 py-2 rounded-xl text-xs font-semibold text-gray-300 hover:text-primary-400 hover:bg-white/5 transition-all ${
                sidebarCollapsed ? 'justify-center' : ''
              }`}
            >
              <Activity className="w-4 h-4 shrink-0" />
              {!sidebarCollapsed && <span className="truncate">{t('sidebar.systemDiagnostics')}</span>}
            </button>

            <button
              onClick={() => {
                setShowConsole(!showConsole);
                if (!showConsole) fetchConsoleLogs();
              }}
              title={t('sidebar.backendConsoleTitle')}
              className={`w-full relative flex items-center gap-3 px-3 py-2 rounded-xl text-xs font-semibold transition-all ${
                sidebarCollapsed ? 'justify-center' : ''
              } ${
                showConsole
                  ? 'bg-emerald-500/15 text-emerald-400'
                  : 'text-gray-300 hover:text-white hover:bg-white/5'
              }`}
            >
              <Terminal className="w-4 h-4 shrink-0" />
              {!sidebarCollapsed && <span className="truncate">{t('sidebar.backendConsole')}</span>}
              {consoleLogs.length > 0 && !sidebarCollapsed && (
                <span className="ml-auto px-1.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 text-[10px] font-bold">
                  {consoleLogs.length > 99 ? '99+' : consoleLogs.length}
                </span>
              )}
            </button>
          </div>
        </aside>

        {/* Main Workspace Column */}
        <div className="flex-1 min-w-0 flex flex-col">
          {/* Top Command Bar */}
          <header className="h-14 shrink-0 border-b border-white/10 bg-dark-900/60 backdrop-blur-xl px-4 flex items-center justify-between gap-3 z-20">
            <div className="flex items-center gap-3 min-w-0">
              <div className="md:hidden p-1.5 bg-dark-800 rounded-lg border border-white/10">
                <AudioLines className="w-4 h-4 text-emerald-400" />
              </div>
              <div className="min-w-0">
                <h2 className="text-sm sm:text-base font-bold text-white truncate">
                  {t(activeWorkspace.titleKey)}
                </h2>
                <p className="hidden sm:block text-[11px] text-gray-400 truncate">
                  {t(activeWorkspace.subtitleKey)}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                onClick={() => setShowPalette(true)}
                className="hidden sm:flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-dark-800/90 hover:bg-dark-700 border border-white/10 text-xs text-gray-400 hover:text-white transition-colors"
                title={t('app.commandPaletteShortcut')}
              >
                <Search className="w-3.5 h-3.5 text-primary-400" />
                <span>{t('app.quickJump')}</span>
                <kbd className="px-1.5 py-0.5 rounded bg-dark-900 border border-white/10 text-[10px] font-mono text-gray-400">
                  Ctrl K
                </kbd>
              </button>
              {gpuConfig?.cuda_available && (
                <button
                  onClick={() => {
                    fetchGpuConfig();
                    setShowGpuModal(true);
                  }}
                  className="hidden lg:flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-dark-800/80 hover:bg-dark-700 border border-white/10 text-[11px] font-mono tabular-nums text-gray-300 hover:text-primary-400 transition-colors"
                  title={t('sidebar.configureGpuTitle')}
                >
                  <Cpu className="w-3.5 h-3.5 text-primary-400" />
                  <span>{gpuConfig.device_count || 1}x GPU</span>
                </button>
              )}
              <GlobalJobTray onNavigateTab={setActiveTab} />
              <div className="md:hidden flex items-center gap-1">
                <button
                  onClick={toggleLanguage}
                  className="px-2 py-1.5 bg-dark-800/80 hover:bg-dark-700 rounded-lg border border-white/10 text-[11px] font-mono font-bold text-primary-300"
                  title={language === 'en' ? t('lang.switchToBs') : t('lang.switchToEn')}
                >
                  {language.toUpperCase()}
                </button>
                <button
                  onClick={() => {
                    fetchGpuConfig();
                    setShowGpuModal(true);
                  }}
                  className="p-2 bg-dark-800/80 hover:bg-dark-700 rounded-lg border border-white/10 text-gray-300"
                  title={t('sidebar.batchBenchmarkTitle')}
                >
                  <Cpu className="w-4 h-4" />
                </button>
                <button
                  onClick={() => {
                    setShowConsole(!showConsole);
                    if (!showConsole) fetchConsoleLogs();
                  }}
                  className="p-2 bg-dark-800/80 hover:bg-dark-700 rounded-lg border border-white/10 text-gray-300"
                  title={t('sidebar.backendConsole')}
                >
                  <Terminal className="w-4 h-4" />
                </button>
              </div>
              <NotificationBell />
            </div>
          </header>

          {/* Mobile Tab Strip (< md) */}
          <div className="md:hidden shrink-0 border-b border-white/10 bg-dark-900/80 px-2 py-1.5 flex items-center gap-1 overflow-x-auto">
            {visibleTabs.map((tab) => {
              const meta = WORKSPACE_META[tab];
              const Icon = meta.icon;
              const isActive = activeTab === tab;
              return (
                <button
                  key={tab}
                  onClick={() => setActiveTab(tab)}
                  className={`shrink-0 flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                    isActive
                      ? 'bg-primary-600 text-white'
                      : 'text-gray-400 hover:text-white bg-dark-800/50'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{t(meta.labelKey)}</span>
                </button>
              );
            })}
          </div>

          {/* Scrollable Workspace Canvas */}
          <main className="flex-1 min-h-0 overflow-y-auto p-3 md:p-5">
            <div className="w-full max-w-[1800px] mx-auto relative">
          {/* Separation Tab */}
          <motion.div
            key="separation"
            initial={{ opacity: 0 }}
            animate={{ opacity: activeTab === 'separation' ? 1 : 0 }}
            transition={{ duration: 0.15 }}
            {...getTabPanelProps('separation')}
            className="glass-card p-6 md:p-8 border border-white/5 bg-gradient-to-b from-dark-800/80 to-dark-900/80 shadow-xl"
          >
            <ErrorBoundary label="Separation">
              <SeparationTab
                isActive={activeTab === 'separation'}
                libraryFile={libraryFileToSeparate}
                initialFilePath={libraryFileToSeparate}
                onFileCleared={() => setLibraryFileToSeparate(null)}
                onClearInitialFile={() => setLibraryFileToSeparate(null)}
                externalBatchId={bulkSeparateBatchId}
                initialBatchId={bulkSeparateBatchId}
                onExternalBatchConsumed={() => setBulkSeparateBatchId(null)}
                onClearBatchId={() => setBulkSeparateBatchId(null)}
                onSendToStudio={(filePath) => {
                  if (filePath) {
                    setStudioFileToOpen(filePath);
                    setActiveTab('studio');
                  }
                }}
              />
            </ErrorBoundary>
          </motion.div>

          {/* Music Analyzer Tab (only when the Antigravity CLI is installed) */}
          {analyzerAvailable === true && (
          <motion.div
            key="analyzer"
            initial={{ opacity: 0 }}
            animate={{ opacity: activeTab === 'analyzer' ? 1 : 0 }}
            transition={{ duration: 0.15 }}
            {...getTabPanelProps('analyzer')}
            className="glass-card p-6 md:p-8 border border-white/5 bg-gradient-to-b from-dark-800/80 to-dark-900/80 shadow-xl"
          >
            <ErrorBoundary label="Music Analyzer">
              <MusicAnalyzerTab
                isActive={activeTab === 'analyzer'}
                libraryFile={libraryFileToAnalyze}
                initialFilePath={libraryFileToAnalyze}
                onFileCleared={() => setLibraryFileToAnalyze(null)}
                onSendToStudio={(filePath) => {
                  if (filePath) {
                    setStudioFileToOpen(filePath);
                    setActiveTab('studio');
                  }
                }}
              />
            </ErrorBoundary>
          </motion.div>
          )}

          {/* Audio Studio Tab */}
          <motion.div
            key="studio"
            initial={{ opacity: 0 }}
            animate={{ opacity: activeTab === 'studio' ? 1 : 0 }}
            transition={{ duration: 0.15 }}
            {...getTabPanelProps('studio')}
            className="rounded-xl border border-white/10 overflow-hidden shadow-xl"
          >
            {(activeTab === 'studio' || hasOpenedStudio) && (
              <Suspense fallback={
                <div role="status" aria-live="polite" className="flex min-h-[320px] items-center justify-center gap-3 bg-[#0c1014] text-sm text-gray-400">
                  <span className="h-4 w-4 animate-spin rounded-full border-2 border-gray-600 border-t-amber-400" aria-hidden="true" />
                  {t('app.loadingStudio')}
                </div>
              }>
                <ErrorBoundary label="Audio Studio">
                  <AudioStudioTab
                    isActive={activeTab === 'studio'}
                    initialFilePath={studioFileToOpen}
                    onClearInitialFile={() => setStudioFileToOpen(null)}
                    initialProjectId={studioProjectToOpen}
                    onClearInitialProject={() => setStudioProjectToOpen(null)}
                  />
                </ErrorBoundary>
              </Suspense>
            )}
          </motion.div>

          {/* Downloader Tab */}
          <motion.div
            key="downloader"
            initial={{ opacity: 0 }}
            animate={{ opacity: activeTab === 'downloader' ? 1 : 0 }}
            transition={{ duration: 0.15 }}
            {...getTabPanelProps('downloader')}
            className="glass-card p-6 md:p-8 border border-white/5 bg-gradient-to-b from-dark-800/80 to-dark-900/80 shadow-xl"
          >
            <ErrorBoundary label="Downloader">
              <DownloaderTab
                isActive={activeTab === 'downloader'}
                analyzingProgress={analyzingProgress}
                onSeparate={(filePath) => {
                  setLibraryFileToSeparate(filePath);
                  setActiveTab('separation');
                }}
              />
            </ErrorBoundary>
          </motion.div>

          {/* Library Tab */}
          <motion.div
            key="library"
            initial={{ opacity: 0 }}
            animate={{ opacity: activeTab === 'library' ? 1 : 0 }}
            transition={{ duration: 0.15 }}
            {...getTabPanelProps('library')}
            className="glass-card p-6 md:p-8 border border-white/5 bg-gradient-to-b from-dark-800/80 to-dark-900/80 shadow-xl"
          >
            <ErrorBoundary label="Library">
              <LibraryTab
                isActive={activeTab === 'library'}
                onOpenProject={(projectId) => {
                  setStudioProjectToOpen(projectId);
                  setActiveTab('studio');
                }}
                onSeparate={(filePath) => {
                  setLibraryFileToSeparate(filePath);
                  setActiveTab('separation');
                }}
                onAnalyze={analyzerAvailable ? (filePath) => {
                  setLibraryFileToAnalyze(filePath);
                  setActiveTab('analyzer');
                } : undefined}
                onSendToStudio={(filePath) => {
                  if (filePath) {
                    setStudioFileToOpen(filePath);
                    setActiveTab('studio');
                  }
                }}
                onBulkSeparate={(batchId) => {
                  setBulkSeparateBatchId(batchId);
                  setActiveTab('separation');
                }}
              />
            </ErrorBoundary>
          </motion.div>
            </div>
          </main>
        </div>
      </div>

      {/* Docked Bottom Audio Player */}
      <AudioPlayer docked />

      <Toaster position="bottom-right" toastOptions={{
          style: {
            background: '#1f2937', /* dark-800 roughly */
            color: '#fff',
            border: '1px solid rgba(255,255,255,0.1)',
            backdropFilter: 'blur(10px)'
          },
          success: {
            iconTheme: {
              primary: '#10b981',
              secondary: '#fff',
            },
          },
        }} />

        {/* Console Logs Modal */}
        <AnimatePresence>
          {showConsole && (
            <motion.div
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 20 }}
              className="fixed bottom-4 right-4 left-4 md:left-auto md:w-[600px] bg-dark-900/95 backdrop-blur-xl border border-white/10 rounded-xl shadow-2xl z-50 overflow-hidden"
              style={{ maxHeight: '70vh' }}
            >
              {/* Console Header */}
              <div className="flex items-center justify-between p-4 border-b border-white/10 bg-dark-800/50">
                <div className="flex items-center space-x-2">
                  <Terminal className="w-5 h-5 text-emerald-400" />
                  <h3 className="text-white font-bold">{t('console.title')}</h3>
                  <span className="text-xs text-gray-500">{t('console.logsCount', { count: consoleLogs.length })}</span>
                </div>
                <div className="flex items-center space-x-2">
                  <button
                    onClick={clearConsoleLogs}
                    className="p-1.5 hover:bg-red-500/20 text-gray-400 hover:text-red-400 rounded-lg transition-all"
                    title={t('console.clearLogs')}
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                  <button
                    onClick={() => setShowConsole(false)}
                    className="p-1.5 hover:bg-white/10 text-gray-400 hover:text-white rounded-lg transition-all"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Console Output */}
              <div className="p-4 overflow-y-auto font-mono text-xs space-y-1" style={{ maxHeight: '50vh' }}>
                {consoleLogs.length === 0 ? (
                  <div className="text-gray-500 text-center py-8">
                    <Terminal className="w-8 h-8 mx-auto mb-2 opacity-50" />
                    <p>{t('console.empty')}</p>
                  </div>
                ) : (
                  <>
                    {consoleLogs.length > visibleConsoleLogs.length && (
                      <div className="text-gray-500 text-center py-2">
                        {t('console.showingLatest', { visible: visibleConsoleLogs.length, total: consoleLogs.length })}
                      </div>
                    )}
                    {visibleConsoleLogs.map((log, idx) => (
                      <div
                        key={`${consoleLogs.length - visibleConsoleLogs.length + idx}-${log.message}`}
                        className={`whitespace-pre-wrap break-words ${log.level === 'error' ? 'text-red-400 bg-red-900/20' :
                          log.level === 'warning' ? 'text-yellow-400 bg-yellow-900/20' :
                            log.level === 'success' ? 'text-emerald-400 bg-emerald-900/20' :
                              'text-gray-300'
                          } px-2 py-1 rounded`}
                      >
                        {log.message}
                      </div>
                    ))}
                    <div ref={consoleEndRef} />
                  </>
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Dual GPU Batch Size Configuration Modal (Live Setting) */}
        <AnimatePresence>
          {showGpuModal && (
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm"
              onClick={() => setShowGpuModal(false)}
              onKeyDown={(e) => { if (e.key === 'Escape') setShowGpuModal(false); }}
            >
              <motion.div
                role="dialog"
                aria-modal="true"
                aria-label={t('gpu.modalTitle')}
                initial={{ y: 20 }}
                animate={{ y: 0 }}
                exit={{ y: 20 }}
                onClick={(e) => e.stopPropagation()}
                className="bg-dark-900/95 backdrop-blur-xl border border-emerald-500/30 rounded-2xl shadow-2xl w-full max-w-5xl overflow-hidden max-h-[90vh] flex flex-col"
              >
                {/* Modal Header */}
                <div className="flex items-center justify-between p-5 border-b border-white/10 bg-gradient-to-r from-emerald-950/30 to-dark-800/50 flex-shrink-0">
                  <div className="flex items-center space-x-3">
                    <div className="p-2 bg-emerald-500/20 rounded-xl border border-emerald-500/30">
                      <Cpu className="w-5 h-5 text-emerald-400" />
                    </div>
                    <div>
                      <h3 className="text-lg font-bold text-white flex items-center gap-2">
                        {t('gpu.modalTitle')}
                        <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 font-mono">{t('gpu.live')}</span>
                      </h3>
                      <p className="text-xs text-gray-400">{t('gpu.modalSubtitle')}</p>
                    </div>
                  </div>
                  <button
                    onClick={() => setShowGpuModal(false)}
                    aria-label={t('gpu.closeLabel')}
                    autoFocus
                    className="p-1.5 hover:bg-white/10 text-gray-400 hover:text-white rounded-lg transition-all"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>

                {/* Modal Body - 2 Columns */}
                <div className="px-5 pt-4 space-y-1">
                  <label htmlFor="gpu-model" className="block text-xs font-bold text-gray-300">{t('gpu.modelSelectLabel')}</label>
                  <select id="gpu-model" value={gpuModel} onChange={event => setGpuModel(event.target.value)} disabled={benchmarking}
                    className="w-full rounded-xl bg-dark-800 border border-white/10 px-3 py-2 text-sm text-white outline-none focus:border-primary-400 disabled:opacity-50">
                    {gpuModelOptions.map(model => <option key={model.id} value={model.id}>{model.name}</option>)}
                  </select>
                  <p className="text-[11px] text-gray-400">{t('gpu.modelSelectHint')}</p>
                </div>
                <div className="p-5 overflow-y-auto grid grid-cols-1 md:grid-cols-2 gap-5">
                  {/* Left Column: Device Cards & Workload Split */}
                  <div className="space-y-4">
                    <h4 className="text-xs font-black uppercase tracking-wider text-gray-400">{t('gpu.sectionDevices')}</h4>
                    {!gpuConfig?.devices ? (
                      <div className="py-8 text-center text-gray-400">{t('gpu.loadingConfigs')}</div>
                    ) : (
                      gpuConfig.devices.map((device, idx) => {
                        const currentBs = device.model_batch_sizes?.[gpuModel] ?? device.batch_size ?? 4;
                        const recommendation = selectedBenchmark?.device_results?.[device.device_str || `cuda:${device.id}`];
                        return (
                          <div key={device.id || idx} className="rounded-xl border border-white/10 bg-dark-800/70 p-4 space-y-3">
                            <div className="flex items-center justify-between">
                              <div className="flex items-center space-x-2">
                                <span className="px-2 py-0.5 rounded bg-primary-600/30 border border-primary-500/30 text-xs font-mono font-bold text-primary-300">
                                  {device.device_str || `cuda:${device.id}`}
                                </span>
                                <span className="text-sm font-bold text-white">{device.gpu_name}</span>
                              </div>
                              <span className="text-xs text-gray-400 font-mono">{t('gpu.vram', { vram: device.vram_gb })}</span>
                            </div>

                            <div className="flex items-center justify-between pt-1">
                              <div>
                                <span className="text-xs text-gray-300 font-medium">{t('gpu.batchSize')}</span>
                                <p className="text-[11px] text-gray-500">
                                  {recommendation ? t('gpu.recMeasured', { batch: recommendation.best_batch_size, speed: recommendation.best_speed_x }) : device.model_batch_sizes?.[gpuModel] ? t('gpu.recSavedOnly') : t('gpu.recNone')}
                                </p>
                              </div>

                              {/* Batch size selector buttons */}
                              <div className="flex items-center gap-1.5 bg-dark-900 p-1 rounded-xl border border-white/10">
                                {[1, 2, 4, 8].map((val) => (
                                  <button
                                    key={val}
                                    disabled={benchmarking}
                                    onClick={() => updateGpuBatchSize(device.device_str || `cuda:${device.id}`, val)}
                                    className={`px-3 py-1 text-xs font-bold rounded-lg transition-all ${
                                      currentBs === val
                                        ? "bg-emerald-600 text-white shadow-lg shadow-emerald-600/30 scale-105"
                                        : "text-gray-400 hover:text-white hover:bg-white/5"
                                    }`}
                                  >
                                    {val}
                                  </button>
                                ))}
                              </div>
                            </div>
                          </div>
                        );
                      })
                    )}

                    {gpuConfig?.devices?.length >= 2 && (() => {
                      const devices = gpuConfig.devices;
                      const keys = devices.map(deviceKey);
                      const savedSplit = toIntegerSplit(Object.fromEntries(devices.map((d) => [deviceKey(d), d.load_percent])));
                      const split = loadSplit ?? savedSplit;
                      return (
                        <div className="rounded-xl border border-emerald-500/20 bg-dark-800/70 p-4 space-y-3">
                          <div className="flex items-center justify-between">
                            <span className="text-sm font-bold text-white">{t('gpu.workloadSplit')}</span>
                            <span className="text-xs font-mono text-emerald-300">{keys.map((key) => `${split[key]}%`).join(' / ')}</span>
                          </div>
                          {devices.map((device, index) => {
                            const key = keys[index];
                            return (
                              <div key={key} className="space-y-1">
                                <div className="flex justify-between gap-3 text-xs text-gray-300">
                                  <label htmlFor={`gpu-split-${index}`}>{key} · {device.gpu_name}</label>
                                  <span>{split[key]}% · {t('gpu.minOf60', { min: Math.round(60 * split[key] / 100) })}</span>
                                </div>
                                <input
                                  id={`gpu-split-${index}`}
                                  type="range" min="1" max={100 - (keys.length - 1)} step="1"
                                  aria-label={t('gpu.filePercentageAria', { key, name: device.gpu_name })}
                                  value={split[key]}
                                  onChange={(event) => setLoadSplit(rebalanceSplit(split, key, Number(event.target.value)))}
                                  disabled={savingLoadSplit}
                                  className="w-full accent-emerald-500"
                                />
                              </div>
                            );
                          })}
                          <p className="text-[11px] text-gray-400">{t('gpu.splitExample')}</p>
                          {gpuConfig.load_recommendations?.map(recommendation => (
                            <button key={recommendation.model} disabled={savingLoadSplit}
                              onClick={() => setLoadSplit(toIntegerSplit(Object.fromEntries(keys.map((key) => [key, recommendation.load_split[key]]))))}
                              className="block text-xs text-emerald-300 hover:text-emerald-200 disabled:opacity-40">
                              {t('gpu.useRecommendation', { model: recommendation.model, split: keys.map((key) => recommendation.load_split[key]).join('% / ') })}
                            </button>
                          ))}
                          {!!gpuConfig.load_recommendations?.length && <p className="text-[11px] text-gray-500">{t('gpu.splitHint')}</p>}
                          <button onClick={updateGpuLoadSplit} disabled={savingLoadSplit || loadSplit === null}
                            className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-bold disabled:opacity-40">
                            {savingLoadSplit ? t('gpu.savingSplit') : t('gpu.saveSplit')}
                          </button>
                        </div>
                      );
                    })()}
                  </div>

                  {/* Right Column: Benchmark & Auto-Tune & Pipeline Architecture */}
                  <div className="space-y-4">
                    <h4 className="text-xs font-black uppercase tracking-wider text-gray-400">{t('gpu.sectionBenchmark')}</h4>
                    {/* Benchmark & Auto-Tune Fastest Settings */}
                    <div className="rounded-xl border border-primary-400/30 bg-dark-800/80 p-4 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <h4 className="text-sm font-bold text-white flex items-center gap-2">
                            <Gauge className="w-4 h-4 text-primary-400" />
                            {t('gpu.benchmarkTitle')}
                          </h4>
                          <p className="text-[11px] text-gray-400">
                            {t('gpu.benchmarkDesc', { model: gpuModelName })}
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          <select
                            value={benchmarkDuration}
                            onChange={(e) => setBenchmarkDuration(Number(e.target.value))}
                            disabled={benchmarking}
                            className="rounded-xl bg-dark-900 border border-white/10 px-2.5 py-1.5 text-xs text-white outline-none focus:border-primary-400"
                          >
                            <option value={0}>{t('gpu.durationFull')}</option>
                            <option value={300}>{t('gpu.duration5m')}</option>
                            <option value={60}>{t('gpu.duration1m')}</option>
                          </select>
                          <button
                            onClick={runGpuBenchmark}
                            disabled={benchmarking}
                            className="flex items-center gap-2 px-3.5 py-1.5 rounded-xl bg-primary-400 hover:bg-amber-300 text-dark-950 text-xs font-bold shadow-lg shadow-primary-500/20 disabled:opacity-50 transition-all"
                          >
                            {benchmarking ? (
                              <>
                                <Loader2 className="w-4 h-4 animate-spin text-cyan-200" />
                                <span>{t('gpu.testing')}</span>
                              </>
                            ) : (
                              <>
                                <Zap className="w-4 h-4 text-amber-300" />
                                <span>{t('gpu.runBenchmark')}</span>
                              </>
                            )}
                          </button>
                        </div>
                      </div>

                      {benchmarking && (
                        <div className="rounded-lg bg-dark-900/90 p-3 border border-white/5 space-y-2">
                          <div className="flex justify-between text-xs text-gray-300">
                            <span className="font-mono text-primary-400">{benchmarkStep || t('gpu.testingDefault')}</span>
                            <span className="font-bold">{benchmarkProgress}%</span>
                          </div>
                          <div className="h-2 rounded-full bg-dark-950 overflow-hidden">
                            <div
                              className="h-full bg-gradient-to-r from-primary-600 to-primary-400 transition-all duration-300 rounded-full"
                              style={{ width: `${benchmarkProgress}%` }}
                            />
                          </div>
                        </div>
                      )}

                      {selectedBenchmark && !benchmarking && (
                        <div className="rounded-lg bg-dark-900/90 p-3 border border-emerald-500/20 space-y-2 text-xs">
                          <p className="font-bold text-emerald-300 flex items-center gap-1.5">
                            {t('gpu.savedRecsFor', { model: gpuModelName })}
                          </p>
                          <p className="text-[11px] text-gray-400">
                            {new Date(selectedBenchmark.timestamp * 1000).toLocaleString()} · {t('gpu.audioSeconds', { seconds: selectedBenchmark.test_duration_seconds })} · {t('gpu.savedRuns', { count: savedBenchmarks.length, plural: savedBenchmarks.length === 1 ? '' : 's' })}
                          </p>
                          <div className="grid gap-2 sm:grid-cols-2">
                            {Object.entries(selectedBenchmark.device_results || {}).map(([dev, info]) => (
                              <div key={dev} className="rounded-md bg-dark-800/80 p-2 border border-white/5">
                                <span className="font-mono font-bold text-white block">{dev} ({info.gpu_name})</span>
                                <div className="flex justify-between mt-1 text-[11px] text-gray-400">
                                  <span>{t('gpu.fastestBatch')} <strong className="text-emerald-300">{info.best_batch_size}</strong></span>
                                  <span className="text-primary-400">{t('gpu.speedX', { speed: info.best_speed_x })}</span>
                                </div>
                              </div>
                            ))}
                          </div>
                          {selectedBenchmark.optimal_split && (
                            <div className="flex justify-between items-center text-[11px] text-gray-300 pt-1 border-t border-white/5">
                              <span>{t('gpu.optimalSplit')}</span>
                              <span className="font-mono font-bold text-emerald-300">
                                {Object.entries(selectedBenchmark.optimal_split).map(([dev, pct]) => `${dev}: ${pct}%`).join(" | ")}
                              </span>
                            </div>
                          )}
                          <button onClick={applySavedBenchmark} className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-bold">{t('gpu.applySavedRecs')}</button>
                          {savedBenchmarks.length > 1 && <details className="text-gray-400">
                            <summary className="cursor-pointer">{t('gpu.previousBenchmarks')}</summary>
                            {savedBenchmarks.slice(1).map((run, index) => <p key={`${run.timestamp}-${index}`} className="pt-1">
                              {new Date(run.timestamp * 1000).toLocaleString()} — {Object.entries(run.device_results || {}).map(([dev, info]) => `${dev}: ${t('gpu.batchSpeedLine', { batch: info.best_batch_size, speed: info.best_speed_x })}`).join(' | ')}
                            </p>)}
                          </details>}
                        </div>
                      )}
                      {!selectedBenchmark && !benchmarking && <p className="text-xs text-gray-400">{t('gpu.noBenchmarkSaved', { model: gpuModelName })}</p>}
                    </div>

                    <div className="rounded-xl bg-primary-400/10 border border-primary-400/20 p-3.5 text-xs text-amber-200 space-y-2">
                      <p className="font-bold flex items-center gap-1.5 text-sm">
                        {t('gpu.pipelineTitle')}
                      </p>
                      <p className="text-gray-300 leading-relaxed">
                        {t('gpu.pipelineDesc1')}
                      </p>
                      <p className="text-gray-400 leading-relaxed">
                        {t('gpu.pipelineDesc2')}
                      </p>
                    </div>
                  </div>
                </div>

                {/* Modal Footer */}
                <div className="flex justify-end p-4 border-t border-white/10 bg-dark-950/50">
                  <button
                    onClick={() => setShowGpuModal(false)}
                    className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold rounded-xl transition-all shadow-lg"
                  >
                    {t('gpu.done')}
                  </button>
                </div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Settings/System Info Modal */}
        <AnimatePresence>
          {showSettings && (
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm"
              onClick={() => setShowSettings(false)}
            >
              <motion.div
                initial={{ y: 20 }}
                animate={{ y: 0 }}
                exit={{ y: 20 }}
                onClick={(e) => e.stopPropagation()}
                className="bg-dark-900/95 backdrop-blur-xl border border-white/10 rounded-2xl shadow-2xl w-full max-w-2xl overflow-hidden"
                style={{ maxHeight: '80vh' }}
              >
                {/* Header */}
                <div className="flex items-center justify-between p-6 border-b border-white/10">
                  <div className="flex items-center space-x-3">
                    <div className="p-2 bg-primary-400/15 rounded-lg">
                      <Cpu className="w-6 h-6 text-primary-400" />
                    </div>
                    <div>
                      <h3 className="text-xl font-bold text-white">{t('sys.title')}</h3>
                      <p className="text-xs text-gray-500">{t('sys.subtitle')}</p>
                    </div>
                  </div>
                  <div className="flex items-center space-x-2">
                    {/* Run Diagnostics Button */}
                    <button
                      onClick={() => {
                        setShowSettings(false);
                        setShowDiagnostics(true);
                      }}
                      className="px-3 py-1.5 bg-amber-600/20 hover:bg-amber-600/30 text-amber-400 rounded-lg text-xs font-bold transition-all flex items-center space-x-1.5 border border-amber-500/30"
                      title={t('sys.diagnosticsTitle')}
                    >
                      <Activity className="w-3.5 h-3.5" />
                      <span>{t('sys.diagnostics')}</span>
                    </button>
                    {/* Copy Button */}
                    <button
                      onClick={(e) => {
                        if (!systemInfo) return;
                        const markdown = `## System Information

### GPU / CUDA
- **Status:** ${systemInfo.gpu.available ? '✓ Available' : '✗ Not Available'}
- **GPU:** ${systemInfo.gpu.name}
- **VRAM:** ${systemInfo.gpu.vram_total}
- **CUDA:** ${systemInfo.gpu.cuda_version}

### Memory (RAM)
- **Total:** ${systemInfo.memory.total}
- **Available:** ${systemInfo.memory.available}
- **Demucs Usage:** ${systemInfo.memory.demucs_usage}

### Storage
- **Total Space:** ${systemInfo.storage.total}
- **Free Space:** ${systemInfo.storage.free}
- **Output Folder:** ${systemInfo.storage.output_folder} (${systemInfo.storage.output_size})
- **Download Folder:** ${systemInfo.storage.download_folder} (${systemInfo.storage.download_size})

### Processing Config
- **Demucs Workers:** ${systemInfo.processing.demucs_workers}
- **Segment Duration:** ${systemInfo.processing.segment_duration}

### Library Stats
- **Total Files:** ${systemInfo.library.total_files}
- **Total Size:** ${systemInfo.library.total_size}

### Package Versions
${Object.entries(systemInfo.packages)
                            .filter(([pkg]) => pkg !== 'fdk_aac')
                            .map(([pkg, version]) => `- **${pkg}:** ${version}`)
                            .join('\n')}
`;
                        navigator.clipboard.writeText(markdown);
                        // Show brief success feedback
                        const btn = e.currentTarget;
                        btn.classList.add('text-emerald-400');
                        setTimeout(() => btn.classList.remove('text-emerald-400'), 1000);
                      }}
                      className="p-2 hover:bg-emerald-600/20 text-gray-400 hover:text-emerald-400 rounded-lg transition-all"
                      title={t('sys.copyMarkdownTitle')}
                      disabled={!systemInfo}
                    >
                      <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 5H6a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2v-1M8 5a2 2 0 002 2h2a2 2 0 002-2M8 5a2 2 0 012-2h2a2 2 0 012 2m0 0h2a2 2 0 012 2v3m2 4H10m0 0l3-3m-3 3l3 3" />
                      </svg>
                    </button>
                    {/* Close Button */}
                    <button
                      onClick={() => setShowSettings(false)}
                      className="p-2 hover:bg-white/10 text-gray-400 hover:text-white rounded-lg transition-all"
                    >
                      <X className="w-5 h-5" />
                    </button>
                  </div>
                </div>

                {/* Content */}
                <div className="p-6 overflow-y-auto" style={{ maxHeight: '60vh' }}>
                  {!systemInfo ? (
                    <div className="flex items-center justify-center py-12">
                      <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary-400"></div>
                      <span className="ml-3 text-gray-400">{t('sys.loading')}</span>
                    </div>
                  ) : (
                    <div className="space-y-4">
                      {/* GPU Section */}
                      <div className="bg-dark-800/50 rounded-xl p-4 border border-white/5">
                        <div className="flex items-center space-x-2 mb-3">
                          <Cpu className="w-5 h-5 text-primary-400" />
                          <h4 className="text-white font-bold">{t('sys.gpuCuda')}</h4>
                        </div>
                        <div className="grid grid-cols-2 gap-3 text-sm">
                          <div>
                            <span className="text-gray-500">{t('sys.status')}</span>
                            <p className={`font-medium ${systemInfo.gpu.available ? 'text-emerald-400' : 'text-red-400'}`}>
                              {systemInfo.gpu.available ? t('sys.gpuAvailable') : t('sys.gpuNotAvailable')}
                            </p>
                          </div>
                          {systemInfo.gpu.available && (
                            <>
                              <div>
                                <span className="text-gray-500">{t('sys.gpuModel')}</span>
                                <p className="text-white font-medium">{systemInfo.gpu.name}</p>
                              </div>
                              <div>
                                <span className="text-gray-500">{t('sys.vram')}</span>
                                <p className="text-white font-medium">{systemInfo.gpu.vram_total}</p>
                              </div>
                              <div>
                                <span className="text-gray-500">{t('sys.cudaVersion')}</span>
                                <p className="text-white font-medium">{systemInfo.gpu.cuda_version}</p>
                              </div>
                            </>
                          )}
                          {!systemInfo.gpu.available && (
                            <div className="col-span-2">
                              <div className="flex items-start space-x-2 text-yellow-400 text-xs">
                                <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />
                                <p>{t('sys.cpuFallbackWarning')}</p>
                              </div>
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Memory Section */}
                      <div className="bg-dark-800/50 rounded-xl p-4 border border-white/5">
                        <div className="flex items-center space-x-2 mb-3">
                          <Cpu className="w-5 h-5 text-amber-300" />
                          <h4 className="text-white font-bold">{t('sys.memory')}</h4>
                        </div>
                        <div className="grid grid-cols-2 gap-3 text-sm">
                          <div>
                            <span className="text-gray-500">{t('sys.total')}</span>
                            <p className="text-white font-medium">{systemInfo.memory.total}</p>
                          </div>
                          <div>
                            <span className="text-gray-500">{t('sys.available')}</span>
                            <p className="text-white font-medium">{systemInfo.memory.available}</p>
                          </div>
                          <div className="col-span-2">
                            <span className="text-gray-500">{t('sys.demucsUsage')}</span>
                            <p className="text-yellow-400 font-medium text-xs">{systemInfo.memory.demucs_usage}</p>
                          </div>
                        </div>
                      </div>

                      {/* Storage Section */}
                      <div className="bg-dark-800/50 rounded-xl p-4 border border-white/5">
                        <div className="flex items-center space-x-2 mb-3">
                          <Download className="w-5 h-5 text-emerald-400" />
                          <h4 className="text-white font-bold">{t('sys.storage')}</h4>
                        </div>
                        <div className="grid grid-cols-2 gap-3 text-sm">
                          <div>
                            <span className="text-gray-500">{t('sys.totalSpace')}</span>
                            <p className="text-white font-medium">{systemInfo.storage.total}</p>
                          </div>
                          <div>
                            <span className="text-gray-500">{t('sys.freeSpace')}</span>
                            <p className={`font-medium ${parseFloat(systemInfo.storage.free) < 10 ? 'text-red-400' : 'text-white'
                              }`}>{systemInfo.storage.free}</p>
                          </div>
                          <div className="col-span-2">
                            <span className="text-gray-500">{t('sys.outputFolder')}</span>
                            <p className="text-gray-400 font-mono text-xs truncate">
                              {systemInfo.storage.output_folder}
                              <span className="text-emerald-400 ml-2">({systemInfo.storage.output_size})</span>
                            </p>
                          </div>
                          <div className="col-span-2">
                            <span className="text-gray-500">{t('sys.downloadFolder')}</span>
                            <p className="text-gray-400 font-mono text-xs truncate">
                              {systemInfo.storage.download_folder}
                              <span className="text-emerald-400 ml-2">({systemInfo.storage.download_size})</span>
                            </p>
                          </div>
                        </div>
                      </div>

                      {/* Processing Section */}
                      <div className="bg-dark-800/50 rounded-xl p-4 border border-white/5">
                        <div className="flex items-center space-x-2 mb-3">
                          <Info className="w-5 h-5 text-orange-400" />
                          <h4 className="text-white font-bold">{t('sys.processingConfig')}</h4>
                        </div>
                        <div className="grid grid-cols-2 gap-3 text-sm">
                          <div>
                            <span className="text-gray-500">{t('sys.demucsWorkers')}</span>
                            <p className="text-white font-medium">{systemInfo.processing.demucs_workers}</p>
                          </div>
                          <div>
                            <span className="text-gray-500">{t('sys.segmentDuration')}</span>
                            <p className="text-white font-medium">{systemInfo.processing.segment_duration}</p>
                          </div>
                        </div>
                      </div>

                      {/* Library Stats */}
                      <div className="bg-dark-800/50 rounded-xl p-4 border border-white/5">
                        <div className="flex items-center space-x-2 mb-3">
                          <Library className="w-5 h-5 text-primary-400" />
                          <h4 className="text-white font-bold">{t('sys.libraryStats')}</h4>
                        </div>
                        <div className="grid grid-cols-2 gap-3 text-sm">
                          <div>
                            <span className="text-gray-500">{t('sys.totalFiles')}</span>
                            <p className="text-white font-medium">{systemInfo.library.total_files}</p>
                          </div>
                          <div>
                            <span className="text-gray-500">{t('sys.totalSize')}</span>
                            <p className="text-white font-medium">{systemInfo.library.total_size}</p>
                          </div>
                        </div>
                      </div>

                      {/* Packages Section */}
                      <div className="bg-dark-800/50 rounded-xl p-4 border border-white/5">
                        <div className="flex items-center space-x-2 mb-3">
                          <Info className="w-5 h-5 text-emerald-400" />
                          <h4 className="text-white font-bold">{t('sys.packageVersions')}</h4>
                        </div>
                        <div className="grid grid-cols-2 gap-3 text-sm">
                          {Object.entries(systemInfo.packages)
                            .filter(([pkg]) => pkg !== 'fdk_aac')
                            .map(([pkg, version]) => (
                              <div key={pkg}>
                                <span className="text-gray-500 capitalize">{pkg.replace(/-/g, ' ')}:</span>
                                {pkg === 'ffmpeg' ? (
                                  <p className="flex items-center space-x-2 mt-0.5">
                                    <span className={`font-medium ${systemInfo.packages.fdk_aac === false ? 'text-red-400' : 'text-white'
                                      }`}>
                                      {version}
                                    </span>
                                    <span className={`text-xs ${systemInfo.packages.fdk_aac === false ? 'text-red-400' : 'text-emerald-400'
                                      }`}>
                                      {systemInfo.packages.fdk_aac === false
                                        ? t('sys.fdkMissing')
                                        : t('sys.fdkInstalled')}
                                    </span>
                                  </p>
                                ) : (
                                  <p className="text-white font-medium">{version}</p>
                                )}
                              </div>
                            ))}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Diagnostics Panel */}
        <AnimatePresence>
          {showDiagnostics && (
            <DiagnosticsPanel onClose={() => setShowDiagnostics(false)} />
          )}
        </AnimatePresence>

        {/* Command Palette (Ctrl+K) */}
        <CommandPalette
          open={showPalette}
          onClose={() => setShowPalette(false)}
          loadMore={loadPaletteItems}
          actions={[
            {
              id: 'lib-missing',
              label: t('palette.libMissing'),
              group: t('palette.groupLibrary'),
              icon: Library,
              keywords: 'missing deleted re-download broken nedostaju',
              run: () => showInLibrary({ typeFilter: 'missing', search: '' }),
            },
            {
              id: 'lib-recent',
              label: t('palette.libRecent'),
              group: t('palette.groupLibrary'),
              icon: Library,
              keywords: 'recent separated new results nedavno',
              run: () => showInLibrary({ typeFilter: 'recent', search: '' }),
            },
            ...visibleTabs.map((tab) => ({
              id: `tab-${tab}`,
              label: t('palette.goTo', { label: t(WORKSPACE_META[tab].labelKey) }),
              group: t('palette.groupWorkspace'),
              icon: WORKSPACE_META[tab].icon,
              keywords: `${tab} ${t(WORKSPACE_META[tab].subtitleKey)}`,
              run: () => setActiveTab(tab),
            })),
            {
              id: 'open-gpu',
              label: t('palette.openGpu'),
              group: t('palette.groupSystem'),
              icon: Cpu,
              keywords: 'gpu cuda batch benchmark split',
              run: () => {
                fetchGpuConfig();
                setShowGpuModal(true);
              },
            },
            {
              id: 'open-diagnostics',
              label: t('palette.openDiagnostics'),
              group: t('palette.groupSystem'),
              icon: Activity,
              keywords: 'diagnostics ffmpeg torch system dijagnostika',
              run: () => {
                setShowSettings(true);
                fetchSystemInfo();
              },
            },
            {
              id: 'toggle-console',
              label: showConsole ? t('palette.closeConsole') : t('palette.openConsole'),
              group: t('palette.groupTools'),
              icon: Terminal,
              keywords: 'logs console terminal konzola',
              run: () => {
                setShowConsole((v) => !v);
                if (!showConsole) fetchConsoleLogs();
              },
            },
            {
              id: 'toggle-sidebar',
              label: sidebarCollapsed ? t('palette.expandSidebar') : t('palette.collapseSidebar'),
              group: t('palette.groupView'),
              icon: sidebarCollapsed ? PanelLeftOpen : PanelLeftClose,
              keywords: 'sidebar nav rail traka',
              run: toggleSidebar,
            },
            {
              id: 'toggle-language',
              label: t('palette.switchLanguage', { lang: language === 'en' ? 'Bosanski' : 'English' }),
              group: t('palette.groupView'),
              icon: Languages,
              keywords: 'language bosnian english jezik bosanski engleski',
              run: toggleLanguage,
            },
          ]}
        />
    </div>
  );
}

function App() {
  return (
    <LiveEventsProvider>
      <NotificationProvider>
        <AudioPlayerProvider>
          <AppContent />
        </AudioPlayerProvider>
      </NotificationProvider>
    </LiveEventsProvider>
  );
}

export default App;
