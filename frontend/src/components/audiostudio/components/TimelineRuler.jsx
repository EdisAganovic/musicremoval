import React, { useRef, useCallback, useEffect, useState } from "react";
import { formatTime, snapToGrid } from "../utils/audioMath";
import { rulerTicks } from "../utils/timelineViewport";

export function TimelineRuler({
  duration,
  currentTime,
  zoomLevel,
  snapGrid,
  hoverTime,
  setHoverTime,
  seekTo,
  activeTracks,
  timelineRulerRef,
  markers = [],
  onMarkerJump,
  onMarkerRename,
  onMarkerRemove
}) {
  const isScrubbingRef = useRef(false);
  const [viewport, setViewport] = useState({ width: 1000, from: 0, to: 1 });
  useEffect(() => {
    const ruler = timelineRulerRef.current;
    const container = ruler?.closest('.studio-timeline');
    if (!ruler || !container) return;
    const update = () => {
      const rect = ruler.getBoundingClientRect();
      const view = container.getBoundingClientRect();
      const mixer = container.querySelector('.studio-mixer-heading')?.offsetWidth || 288;
      setViewport({ width: rect.width, from: Math.max(0, (view.left + mixer - rect.left) / rect.width), to: Math.min(1, (view.right - rect.left) / rect.width) });
    };
    update();
    const observer = new ResizeObserver(update); observer.observe(ruler); observer.observe(container);
    container.addEventListener('scroll', update, { passive: true });
    return () => { observer.disconnect(); container.removeEventListener('scroll', update); };
  }, [timelineRulerRef, zoomLevel, duration]);

  const handleRulerMouseDown = useCallback((e) => {
    e.preventDefault();
    isScrubbingRef.current = true;
    const ruler = timelineRulerRef.current;
    if (!ruler) return;
    const rect = ruler.getBoundingClientRect();

    const updateTimeFromEvent = (event) => {
      const x = Math.max(0, Math.min(rect.width, event.clientX - rect.left));
      const rawTime = (x / rect.width) * (duration || 30);
      const snapped = snapToGrid(rawTime, snapGrid);
      seekTo(snapped, activeTracks);
    };

    updateTimeFromEvent(e);

    const onMouseMove = (moveEvent) => {
      if (isScrubbingRef.current) {
        updateTimeFromEvent(moveEvent);
      }
    };

    const onMouseUp = () => {
      isScrubbingRef.current = false;
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
    };

    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
  }, [duration, snapGrid, seekTo, activeTracks, timelineRulerRef]);

  const handleMouseMove = useCallback((e) => {
    const ruler = timelineRulerRef.current;
    if (!ruler) return;
    const rect = ruler.getBoundingClientRect();
    const x = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
    const t = (x / rect.width) * (duration || 30);
    setHoverTime(t);
  }, [duration, setHoverTime, timelineRulerRef]);

  // Generate dynamic ruler ticks based on duration and zoom
  const ticks = rulerTicks(duration || 30, viewport.width, viewport.from, viewport.to);

  return (
    <div
      ref={timelineRulerRef}
      onMouseDown={handleRulerMouseDown}
      onMouseMove={handleMouseMove}
      onMouseLeave={() => setHoverTime(null)}
      className="relative h-7 bg-[#090f20] border-b border-gray-800/90 cursor-pointer select-none overflow-hidden"
      title="Click or drag to scrub playhead"
    >
      {/* Ticks */}
      {ticks.map((tick, idx) => (
        <div
          key={idx}
          className="absolute top-0 bottom-0 flex flex-col justify-between pointer-events-none"
          style={{ left: `${tick.time / (duration || 30) * 100}%` }}
        >
          <span className="text-[9px] font-mono font-semibold text-gray-400 pl-1">
            {tick.step < 1 ? `${tick.time.toFixed(3)}s` : formatTime(tick.time)}
          </span>
          <div className="w-px h-2 bg-gray-700 self-start" />
        </div>
      ))}

      {/* Markers */}
      {markers.map((m) => (
        <button
          key={m.id}
          type="button"
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => { e.stopPropagation(); onMarkerJump?.(m); }}
          onDoubleClick={(e) => { e.stopPropagation(); onMarkerRename?.(m); }}
          onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); onMarkerRemove?.(m); }}
          className="absolute top-0 bottom-0 z-30 flex items-start border-l border-amber-400 pl-0.5 text-left"
          style={{ left: `${(m.time / (duration || 30)) * 100}%` }}
          title={`${m.label} · ${formatTime(m.time)} — click: jump · double-click: rename · right-click: delete`}
        >
          <span className="max-w-[90px] truncate rounded-r bg-amber-500/90 px-1 text-[9px] font-bold leading-4 text-black">
            {m.label}
          </span>
        </button>
      ))}

      {/* Hover Needle */}
      {hoverTime !== null && (
        <div
          className="absolute top-0 bottom-0 w-px bg-cyan-400/50 pointer-events-none z-10"
          style={{ left: `${(hoverTime / (duration || 30)) * 100}%` }}
        >
          <span className="absolute -top-0.5 left-1 bg-black/90 text-cyan-300 text-[8px] font-mono px-1 rounded shadow">
            {formatTime(hoverTime)}
          </span>
        </div>
      )}

      {/* Master Playhead Indicator Needle */}
      <div
        className="absolute top-0 bottom-0 w-0.5 bg-cyan-400 shadow-[0_0_8px_rgba(6,182,212,1)] pointer-events-none z-20"
        style={{ left: `${(currentTime / (duration || 30)) * 100}%` }}
      >
        <div className="w-2.5 h-2.5 -translate-x-[4px] -top-1 bg-cyan-400 rotate-45 rounded-sm shadow-md" />
      </div>
    </div>
  );
}
