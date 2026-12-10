import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Search, ArrowRight, Command } from 'lucide-react';
import { useLanguage } from '../i18n/LanguageContext';

export default function CommandPalette({ open, onClose, actions = [], loadMore }) {
  const { t } = useLanguage();
  const [extra, setExtra] = useState([]);
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef(null);

  useEffect(() => {
    if (open) {
      setQuery('');
      setSelectedIndex(0);
      setTimeout(() => inputRef.current?.focus(), 10);
    }
  }, [open]);

  // Files and Studio projects are loaded when the palette opens and shown once you type something
  useEffect(() => {
    if (!open || !loadMore) return;
    let cancelled = false;
    loadMore().then((items) => !cancelled && setExtra(items || [])).catch(() => {});
    return () => { cancelled = true; };
  }, [open, loadMore]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return actions;
    const found = q.length < 2 ? [] : extra.filter((a) => a.label.toLowerCase().includes(q) || (a.keywords && a.keywords.toLowerCase().includes(q))).slice(0, 8);
    return [...actions.filter(
      (a) =>
        a.label.toLowerCase().includes(q) ||
        (a.group && a.group.toLowerCase().includes(q)) ||
        (a.keywords && a.keywords.toLowerCase().includes(q))
    ), ...found];
  }, [actions, query, extra]);

  useEffect(() => {
    if (!open) return;
    const handleKey = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSelectedIndex((i) => (filtered.length ? (i + 1) % filtered.length : 0));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSelectedIndex((i) =>
          filtered.length ? (i - 1 + filtered.length) % filtered.length : 0
        );
      } else if (e.key === 'Enter' && filtered[selectedIndex]) {
        e.preventDefault();
        filtered[selectedIndex].run();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, filtered, selectedIndex, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.12 }}
          className="fixed inset-0 z-50 flex items-start justify-center pt-[14vh] px-4 bg-black/70 backdrop-blur-sm"
          onClick={onClose}
        >
          <motion.div
            initial={{ opacity: 0, y: -12, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -12, scale: 0.98 }}
            transition={{ duration: 0.14 }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg rounded-xl bg-dark-900 border border-white/15 shadow-2xl overflow-hidden"
          >
            <div className="flex items-center gap-3 px-4 py-3 border-b border-white/10">
              <Search className="w-4 h-4 text-primary-400 shrink-0" />
              <input
                ref={inputRef}
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setSelectedIndex(0);
                }}
                placeholder={t('palette.placeholder')}
                className="w-full bg-transparent text-sm text-white placeholder-gray-500 focus:outline-none"
              />
              <kbd className="hidden sm:inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-dark-800 border border-white/10 text-[10px] font-mono text-gray-400">
                ESC
              </kbd>
            </div>

            <div className="max-h-72 overflow-y-auto p-2 space-y-1">
              {filtered.length === 0 ? (
                <div className="py-8 text-center text-xs text-gray-500">
                  {t('palette.empty')}
                </div>
              ) : (
                filtered.map((item, idx) => {
                  const Icon = item.icon || Command;
                  const active = idx === selectedIndex;
                  return (
                    <button
                      key={item.id}
                      onMouseEnter={() => setSelectedIndex(idx)}
                      onClick={() => {
                        item.run();
                        onClose();
                      }}
                      className={`w-full flex items-center justify-between gap-3 px-3 py-2.5 rounded-lg text-left text-xs transition-colors ${
                        active
                          ? 'bg-primary-400/15 text-white border border-primary-400/30'
                          : 'text-gray-300 hover:bg-white/5 border border-transparent'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-primary-400' : 'text-gray-400'}`} />
                        <span className="font-semibold truncate">{item.label}</span>
                        {item.group && (
                          <span className="text-[10px] uppercase tracking-wider text-gray-500 font-mono">
                            {item.group}
                          </span>
                        )}
                      </div>
                      <ArrowRight className={`w-3.5 h-3.5 shrink-0 ${active ? 'text-primary-400' : 'text-gray-600'}`} />
                    </button>
                  );
                })
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
