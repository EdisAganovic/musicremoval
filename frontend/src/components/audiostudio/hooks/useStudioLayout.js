import { useCallback, useEffect, useState } from "react";

export const DEFAULT_LAYOUT = { videoWidth: 380, videoHeight: 260, mixerWidth: 288, trackHeight: 144, workspaceHeight: 720, videoExpanded: true };
const LIMITS = { videoWidth: [200, 600], videoHeight: [120, 520], mixerWidth: [240, 420], trackHeight: [144, 280], workspaceHeight: [560, 1200] };
const STORAGE_KEY = "audio-studio-layout-v1";

function readLayout() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY)) || {};
    const layout = { ...DEFAULT_LAYOUT };
    for (const [key, [min, max]] of Object.entries(LIMITS)) {
      if (Number.isFinite(saved[key])) layout[key] = Math.max(min, Math.min(max, saved[key]));
    }
    if (typeof saved.videoExpanded === "boolean") layout.videoExpanded = saved.videoExpanded;
    return layout;
  } catch { return { ...DEFAULT_LAYOUT }; }
}

export function useStudioLayout() {
  const [layout, setLayout] = useState(readLayout);
  useEffect(() => {
    const save = () => {
      try { localStorage.setItem(STORAGE_KEY, JSON.stringify(layout)); } catch { /* Storage can be unavailable. */ }
    };
    const timer = setTimeout(save, 200);
    window.addEventListener("pagehide", save);
    return () => { clearTimeout(timer); window.removeEventListener("pagehide", save); };
  }, [layout]);
  const updateLayout = useCallback((key, value) => {
    setLayout(previous => {
      const next = typeof value === "function" ? value(previous[key]) : value;
      const limits = LIMITS[key];
      const bounded = limits ? Math.max(limits[0], Math.min(limits[1], next)) : next;
      return previous[key] === bounded ? previous : { ...previous, [key]: bounded };
    });
  }, []);
  const resetLayout = useCallback(() => setLayout({ ...DEFAULT_LAYOUT }), []);
  return { layout, updateLayout, resetLayout };
}
