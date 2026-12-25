import React, { memo, useRef, useEffect, useState } from "react";
import { Scissors, Trash2, VolumeX } from "lucide-react";
import { roundTo } from "../utils/audioMath";
import { useLanguage } from "../../../i18n/LanguageContext";

function TrackWaveformComponent({
  track,
  bleedRegions,
  duration,
  currentTimeRef,
  isPlaying,
  pausedTime,
  peakData,
  selectedCut,
  setSelectedCut,
  dragSelection,
  setDragSelection,
  fadeOutDurationMs,
  fadeInDurationMs,
  handleTrackMouseDown,
  handleSelectionFadeHandleMouseDown,
  toggleSelectionFade,
  handleSelectionEdgeMouseDown,
  handleFadeHandleMouseDown,
  handleCutResizeMouseDown,
  removeCut,
  applyDeleteCut,
  children,
  applySilenceCut
}) {
  const { t } = useLanguage();
  const canvasRef = useRef(null);
  const playheadRef = useRef(null);
  const laneRef = useRef(null);
  const [laneWidth, setLaneWidth] = useState(0);

  // The overlay adapts to how many pixels the selection really occupies
  useEffect(() => {
    const el = laneRef.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setLaneWidth(el.clientWidth));
    observer.observe(el);
    setLaneWidth(el.clientWidth);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const updatePlayhead = () => {
      if (!playheadRef.current) return;
      const pct = ((currentTimeRef?.current || 0) / (duration || 30)) * 100;
      playheadRef.current.style.left = `${pct}%`;
    };

    updatePlayhead();
    if (!isPlaying) return;

    let raf;
    const tick = () => {
      updatePlayhead();
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [currentTimeRef, duration, isPlaying, pausedTime]);

  // Render Canvas Waveform
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || children) return;
    const draw = () => {
    const ctx = canvas.getContext("2d");
    const dpr = window.devicePixelRatio || 1;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, width, height);

    const activePeaks = (peakData && peakData.min && peakData.min.length > 0) ? peakData : null;

    if (!activePeaks || !activePeaks.min || activePeaks.min.length === 0) {
      // Background grid lines
      ctx.strokeStyle = "rgba(255, 255, 255, 0.03)";
      ctx.lineWidth = 1;
      for (let x = 0; x < width; x += 40) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, height);
        ctx.stroke();
      }
      return;
    }

    const { min: minPeaks, max: maxPeaks } = activePeaks;
    const numPeaks = minPeaks.length;
    const midY = height / 2;
    const trackColor = track.color || "#3b82f6";

    // Draw waveform bars
    ctx.fillStyle = trackColor;
    const barWidth = Math.max(1, width / numPeaks);

    for (let i = 0; i < numPeaks; i++) {
      const x = (i / numPeaks) * width;
      const minVal = minPeaks[i];
      const maxVal = maxPeaks[i];
      const topY = midY - maxVal * (height * 0.44);
      const bottomY = midY - minVal * (height * 0.44);
      const barHeight = Math.max(1, bottomY - topY);

      ctx.fillRect(x, topY, barWidth, barHeight);
    }
    };
    draw();
    const observer = new ResizeObserver(draw);
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [peakData, track.color, children]);

  return (
    <div
      ref={laneRef}
      onMouseDown={(e) => handleTrackMouseDown(e, track.id)}
      className="waveform-lane flex-1 relative bg-[#040814] h-28 overflow-visible select-none cursor-crosshair border-b border-gray-800/60"
    >
      {/* Waveform Canvas */}
      <canvas ref={canvasRef} className={`w-full h-full block pointer-events-none ${children ? 'invisible' : ''}`} />
      {children}

      {/* AI Bleed Highlight Regions */}
      {bleedRegions?.map((b, idx) => {
        const leftPct = (b.start / (duration || 30)) * 100;
        const widthPct = ((b.end - b.start) / (duration || 30)) * 100;
        return (
          <div
            key={idx}
            className="absolute top-0 bottom-0 bg-amber-500/20 border-x border-amber-500/50 pointer-events-none z-10 flex items-start p-1"
            style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
            title={`AI Detected Music Bleed (${roundTo(b.start, 1)}s - ${roundTo(b.end, 1)}s)`}
          >
            <span className="text-[8px] font-mono text-amber-300 bg-black/80 px-1 rounded">
              Bleed
            </span>
          </div>
        );
      })}

      {/* Applied Cut / Silence / Deleted Overlays */}
      {track.cuts?.map((cut) => {
        const leftPct = (cut.start / (duration || 30)) * 100;
        const widthPct = ((cut.end - cut.start) / (duration || 30)) * 100;
        const isSelected = selectedCut?.cutId === cut.id;
        const isDeleted = cut.deleted || cut.cut_type === 'delete';
        const cutDur = Math.max(0.01, cut.end - cut.start);
        const fadeOutSec = Math.min(cutDur * 0.48, Math.max(0, (cut.fade_out_ms ?? 100) / 1000));
        const fadeInSec = Math.min(cutDur * 0.48, Math.max(0, (cut.fade_in_ms ?? 100) / 1000));
        const fadeOutWidthPct = (fadeOutSec / cutDur) * 100;
        const fadeInWidthPct = (fadeInSec / cutDur) * 100;

        if (isDeleted) {
          return (
            <div
              key={cut.id}
              onClick={(e) => {
                e.stopPropagation();
                setSelectedCut({ trackId: track.id, cutId: cut.id });
              }}
              onMouseDown={(e) => e.stopPropagation()}
              className={`absolute top-0 bottom-0 bg-[repeating-linear-gradient(45deg,#3b0712,#3b0712_10px,#1f0409_10px,#1f0409_20px)] border-y border-dashed border-rose-500/50 shadow-2xl flex items-center justify-between z-20 group/cut select-none ${
                isSelected ? 'ring-2 ring-amber-400 border-x-2 border-amber-400' : 'border-x-2 border-rose-600'
              }`}
              style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
            >
              <div
                onMouseDown={(e) => handleCutResizeMouseDown(e, track.id, cut.id, 'start')}
                className="absolute top-0 bottom-0 left-0 -translate-x-full w-4 cursor-ew-resize hover:bg-emerald-400/20 flex items-center justify-center z-30 group/handle"
                title={t("st.waveform.restoreStart")}
              >
                <div className="w-2 h-9 bg-emerald-400/80 rounded-full border border-emerald-200 group-hover/handle:bg-white transition-colors" />
              </div>

              <div
                onMouseDown={(e) => e.stopPropagation()}
                className="absolute inset-0 flex items-center justify-center px-1 pointer-events-none z-20"
              >
                <div className="pointer-events-auto max-w-[calc(100%-16px)] flex items-center gap-1.5 bg-[#0a0204]/95 border border-rose-600/80 rounded-full px-2.5 py-1 shadow-2xl backdrop-blur-md text-[9px] font-mono select-none">
                  <Trash2 className="w-3 h-3 text-rose-400 shrink-0" />
                  <span className="text-rose-200 font-bold whitespace-nowrap" title={`Deleted audio segment: ${roundTo(cut.end - cut.start, 2)}s`}>
                    Deleted ({roundTo(cut.end - cut.start, 1)}s)
                  </span>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      removeCut(track.id, cut.id);
                    }}
                    className="px-1.5 py-0.5 bg-rose-500/20 hover:bg-rose-500/40 text-rose-200 hover:text-white rounded text-[8px] font-bold border border-rose-500/40 transition-all hover:scale-105 active:scale-95 cursor-pointer ml-0.5"
                    title={t("st.waveform.restoreTitle")}
                  >
                    {t("st.waveform.restore")}
                  </button>
                </div>
              </div>

              <div
                onMouseDown={(e) => handleCutResizeMouseDown(e, track.id, cut.id, 'end')}
                className="absolute top-0 bottom-0 right-0 translate-x-full w-4 cursor-ew-resize hover:bg-emerald-400/20 flex items-center justify-center z-30 group/handle"
                title={t("st.waveform.restoreEnd")}
              >
                <div className="w-2 h-9 bg-emerald-400/80 rounded-full border border-emerald-200 group-hover/handle:bg-white transition-colors" />
              </div>
            </div>
          );
        }

        return (
          <div
            key={cut.id}
            onClick={(e) => {
              e.stopPropagation();
              setSelectedCut({ trackId: track.id, cutId: cut.id });
            }}
            onMouseDown={(e) => e.stopPropagation()}
            className={`absolute top-0 bottom-0 bg-rose-950/80 border-y border-rose-500/30 shadow-2xl flex items-center justify-between z-20 group/cut select-none transition-all ${
              isSelected ? 'ring-2 ring-amber-400 border-x-2 border-amber-400' : 'border-x-2 border-rose-500'
            }`}
            style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
          >
            {/* Left Fade-Out SVG Curve */}
            <div
              className="absolute top-0 bottom-0 left-0 pointer-events-none overflow-hidden"
              style={{ width: `${fadeOutWidthPct}%` }}
            >
              <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="w-full h-full">
                <defs>
                  <linearGradient id={`grad_out_${cut.id}`} x1="0%" y1="0%" x2="0%" y2="100%">
                    <stop offset="0%" stopColor="#f43f5e" stopOpacity="0.45" />
                    <stop offset="100%" stopColor="#f43f5e" stopOpacity="0.05" />
                  </linearGradient>
                </defs>
                <path d="M 0 0 C 45 0, 55 100, 100 100 L 0 100 Z" fill={`url(#grad_out_${cut.id})`} />
                <path d="M 0 0 C 45 0, 55 100, 100 100" fill="none" stroke="#f43f5e" strokeWidth="2.5" />
              </svg>
              <div className="absolute top-0 bottom-0 right-0 border-r border-dashed border-rose-400/50" />
            </div>

            {/* Left DAW Fade-Out Drag Handle (Elevated above track) */}
            <div
              onMouseDown={(e) => handleFadeHandleMouseDown(e, track.id, cut.id, 'fade_out')}
              style={{ left: `${fadeOutWidthPct}%` }}
              className="absolute -top-3 -translate-x-1/2 w-5 h-5 bg-rose-500 hover:bg-rose-400 border-2 border-white rounded-full shadow-[0_0_12px_rgba(244,63,94,1)] cursor-ew-resize hover:scale-125 transition-transform z-50 flex items-center justify-center group/fadeout pointer-events-auto"
              title={`Fade Out: ${cut.fade_out_ms ?? 100}ms (Drag horizontally)`}
            >
              <div className="w-1.5 h-1.5 bg-white rounded-full pointer-events-none" />
              <span className="opacity-0 group-hover/fadeout:opacity-100 absolute -top-6 left-1/2 -translate-x-1/2 bg-black/95 text-rose-300 text-[10px] font-mono font-bold px-2 py-0.5 rounded shadow-xl whitespace-nowrap pointer-events-none border border-rose-500/50 z-50">
                Fade Out: {cut.fade_out_ms ?? 100}ms
              </span>
            </div>

            {/* Right Fade-In SVG Curve */}
            <div
              className="absolute top-0 bottom-0 right-0 pointer-events-none overflow-hidden"
              style={{ width: `${fadeInWidthPct}%` }}
            >
              <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="w-full h-full">
                <defs>
                  <linearGradient id={`grad_in_${cut.id}`} x1="0%" y1="0%" x2="0%" y2="100%">
                    <stop offset="0%" stopColor="#10b981" stopOpacity="0.45" />
                    <stop offset="100%" stopColor="#10b981" stopOpacity="0.05" />
                  </linearGradient>
                </defs>
                <path d="M 0 100 C 45 100, 55 0, 100 0 L 100 100 Z" fill={`url(#grad_in_${cut.id})`} />
                <path d="M 0 100 C 45 100, 55 0, 100 0" fill="none" stroke="#10b981" strokeWidth="2.5" />
              </svg>
              <div className="absolute top-0 bottom-0 left-0 border-l border-dashed border-emerald-400/50" />
            </div>

            {/* Right DAW Fade-In Drag Handle (Elevated above track) */}
            <div
              onMouseDown={(e) => handleFadeHandleMouseDown(e, track.id, cut.id, 'fade_in')}
              style={{ right: `${fadeInWidthPct}%` }}
              className="absolute -top-3 translate-x-1/2 w-5 h-5 bg-emerald-500 hover:bg-emerald-400 border-2 border-white rounded-full shadow-[0_0_12px_rgba(16,185,129,1)] cursor-ew-resize hover:scale-125 transition-transform z-50 flex items-center justify-center group/fadein pointer-events-auto"
              title={`Fade In: ${cut.fade_in_ms ?? 100}ms (Drag horizontally)`}
            >
              <div className="w-1.5 h-1.5 bg-white rounded-full pointer-events-none" />
              <span className="opacity-0 group-hover/fadein:opacity-100 absolute -top-6 left-1/2 -translate-x-1/2 bg-black/95 text-emerald-300 text-[10px] font-mono font-bold px-2 py-0.5 rounded shadow-xl whitespace-nowrap pointer-events-none border border-emerald-500/50 z-50">
                Fade In: {cut.fade_in_ms ?? 100}ms
              </span>
            </div>

            {/* Left Resize Handle */}
            <div
              onMouseDown={(e) => handleCutResizeMouseDown(e, track.id, cut.id, 'start')}
              className="absolute top-0 bottom-0 left-0 w-3 cursor-ew-resize hover:bg-rose-400/40 flex items-center justify-center z-30 group/handle"
              title="Drag left/right to adjust cut start time"
            >
              <div className="w-0.5 h-7 bg-rose-300/80 rounded-full group-hover/handle:bg-white group-hover/handle:w-1 transition-all" />
            </div>

            {/* Center Clean Cut Pill */}
            <div
              onMouseDown={(e) => e.stopPropagation()}
              className="absolute inset-0 flex items-center justify-center px-1 pointer-events-none z-20"
            >
              <div className="pointer-events-auto max-w-[calc(100%-20px)] flex items-center gap-1.5 bg-[#060b18]/95 border border-rose-500/60 rounded-full px-2.5 py-1 shadow-2xl backdrop-blur-md text-[10px] font-mono select-none">
                <Scissors className="w-3 h-3 text-rose-400 shrink-0" />
                <span className="text-rose-200 font-bold whitespace-nowrap" title={`Silenced region: ${roundTo(cut.end - cut.start, 2)}s`}>
                  {roundTo(cut.end - cut.start, 1)}s
                </span>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    removeCut(track.id, cut.id);
                  }}
                  className="text-rose-300 hover:text-white p-0.5 hover:bg-rose-600 rounded-full shadow transition-all hover:scale-110 active:scale-95 cursor-pointer shrink-0 ml-0.5"
                  title="Delete Silenced Region (Del)"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
            </div>

            {/* Right Resize Handle */}
            <div
              onMouseDown={(e) => handleCutResizeMouseDown(e, track.id, cut.id, 'end')}
              className="absolute top-0 bottom-0 right-0 w-3 cursor-ew-resize hover:bg-rose-400/40 flex items-center justify-center z-30 group/handle"
              title="Drag left/right to adjust cut end time"
            >
              <div className="w-0.5 h-7 bg-rose-300/80 rounded-full group-hover/handle:bg-white group-hover/handle:w-1 transition-all" />
            </div>
          </div>
        );
      })}

      {/* Interactive Drag Selection Box: adaptive overlay.
          Wide selections get a header strip (fades | duration + actions | fades);
          narrow ones get a thin cap, outward edge tabs and a docked callout. */}
      {dragSelection && dragSelection.trackId === track.id && (() => {
        const total = duration || 30;
        const selStart = Math.min(dragSelection.start, dragSelection.end);
        const selEnd = Math.max(dragSelection.start, dragSelection.end);
        const selDur = Math.max(0.01, selEnd - selStart);
        const selFadeOutSec = Math.min(selDur * 0.48, Math.max(0, (fadeOutDurationMs ?? 100) / 1000));
        const selFadeInSec = Math.min(selDur * 0.48, Math.max(0, (fadeInDurationMs ?? 100) / 1000));
        const outPct = (selFadeOutSec / selDur) * 100;
        const inPct = (selFadeInSec / selDur) * 100;
        const selEndPct = (selEnd / total) * 100;

        // Work out how much room the selection really has on screen
        const selPx = laneWidth ? (selDur / total) * laneWidth : 0;
        const outPx = (outPct / 100) * selPx;
        const inPx = (inPct / 100) * selPx;
        const stripMode = selPx >= 240 && selPx - outPx - inPx >= 190;
        const showFadeHandles = selPx >= 36;
        // The callout is ~340px wide: flip it to the left when there is not enough room on the right
        const rightRoom = laneWidth - (selEnd / total) * laneWidth;
        const leftRoom = (selStart / total) * laneWidth;
        const dockLeft = !stripMode && rightRoom < 360 && leftRoom > rightRoom;
        const stripH = stripMode ? 22 : 5;
        const fmtS = (sec) => `${roundTo(sec, 1)}s`;
        const outOn = selFadeOutSec > 0;
        const inOn = selFadeInSec > 0;
        const outLabel = outOn ? `out ${fmtS(selFadeOutSec)}` : "out off";
        const inLabel = inOn ? `in ${fmtS(selFadeInSec)}` : "in off";

        // Per-side fade switches: click to turn a fade off (hard edge) or back on
        const fadeSwitch = (type, on, label, compact) => (
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); toggleSelectionFade?.(type); }}
            aria-pressed={on}
            className={`h-[18px] px-1.5 rounded-md text-[10px] font-mono font-medium transition cursor-pointer ${
              compact
                ? on ? "bg-amber-950/25 text-amber-950 hover:bg-amber-950/40" : "text-amber-950/70 line-through border border-amber-950/40 hover:bg-amber-950/15"
                : on ? "bg-white/10 text-amber-200 hover:bg-white/20" : "text-gray-500 line-through border border-gray-600 hover:bg-white/10"
            }`}
            title={on ? `Turn off ${type === "fade_out" ? "fade out (hard start)" : "fade in (hard end)"}` : `Turn ${type === "fade_out" ? "fade out" : "fade in"} back on`}
          >
            {label}
          </button>
        );

        const actions = (compact) => (
          <div className="flex items-center gap-1">
            <button
              onClick={(e) => { e.stopPropagation(); applyDeleteCut(dragSelection.trackId, selStart, selEnd); }}
              className={`${compact ? "h-[18px] w-6" : "h-6 w-6"} bg-rose-600 hover:bg-rose-500 text-white rounded-md flex items-center justify-center transition cursor-pointer`}
              title="Delete Audio Segment (Del / Backspace / X)"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={(e) => { e.stopPropagation(); applySilenceCut(); }}
              className={`${compact ? "h-[18px] w-6" : "h-6 w-6"} ${compact ? "text-amber-950 bg-amber-200/90 hover:bg-white" : "bg-amber-500 hover:bg-amber-400 text-black"} rounded-md flex items-center justify-center transition cursor-pointer`}
              title="Silence Region (Z)"
            >
              <VolumeX className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={(e) => { e.stopPropagation(); setDragSelection(null); }}
              className={`${compact ? "h-[18px] text-amber-950 hover:bg-amber-950/15" : "h-6 text-gray-400 hover:text-white hover:bg-white/10"} w-6 rounded-md flex items-center justify-center cursor-pointer text-xs`}
              title="Cancel Selection (Esc)"
            >
              ✕
            </button>
          </div>
        );

        return (
          <div
            className="absolute top-0 bottom-0 z-30 pointer-events-none"
            style={{
              left: `${(selStart / total) * 100}%`,
              width: `${Math.max(0.2, (selDur / total) * 100)}%`
            }}
          >
            {/* Selection tint */}
            <div className="absolute inset-x-0 bottom-0 bg-amber-400/10" style={{ top: stripH }} />

            {/* Curved fade ramps: shaded wedge above the curve, white curve on top */}
            <svg
              viewBox="0 0 100 100" preserveAspectRatio="none" overflow="visible"
              className="absolute left-0 bottom-0 pointer-events-none"
              style={{ top: stripH + 4, width: `${outPct}%`, height: `calc(100% - ${stripH + 4}px)` }}
            >
              <path d="M 0 0 C 45 0, 55 100, 100 100 L 100 0 Z" fill="#000" fillOpacity="0.45" />
              <path d="M 0 0 C 45 0, 55 100, 100 100" fill="none" stroke="#fff" strokeWidth="2" vectorEffect="non-scaling-stroke" />
            </svg>
            <svg
              viewBox="0 0 100 100" preserveAspectRatio="none" overflow="visible"
              className="absolute right-0 bottom-0 pointer-events-none"
              style={{ top: stripH + 4, width: `${inPct}%`, height: `calc(100% - ${stripH + 4}px)` }}
            >
              <path d="M 0 100 C 45 100, 55 0, 100 0 L 0 0 Z" fill="#000" fillOpacity="0.45" />
              <path d="M 0 100 C 45 100, 55 0, 100 0" fill="none" stroke="#fff" strokeWidth="2" vectorEffect="non-scaling-stroke" />
            </svg>

            {/* Fade end markers */}
            {showFadeHandles && (
              <>
                <div className="absolute bottom-0 border-l border-dashed border-white/40 pointer-events-none" style={{ left: `${outPct}%`, top: stripH }} />
                <div className="absolute bottom-0 border-l border-dashed border-white/40 pointer-events-none" style={{ left: `${100 - inPct}%`, top: stripH }} />
              </>
            )}

            {/* Header: full strip when wide, thin cap when narrow */}
            {stripMode ? (
              <div className="absolute inset-x-0 top-0 h-[22px] flex bg-amber-500 pointer-events-none overflow-hidden">
                <div className="h-full bg-amber-700 flex items-center justify-center text-[11px] font-mono font-medium text-white whitespace-nowrap overflow-hidden" style={{ width: `${outPct}%` }}>
                  {outPx >= 52 ? outLabel : ""}
                </div>
                <div className="flex-1 min-w-0 h-full flex items-center justify-between px-2 text-[12px] font-mono font-medium text-amber-950">
                  <span className="whitespace-nowrap" title={`${roundTo(selStart, 2)}s ➔ ${roundTo(selEnd, 2)}s`}>{roundTo(selDur, 2)}s</span>
                  <div onMouseDown={(e) => e.stopPropagation()} className="pointer-events-auto flex items-center gap-1.5">
                    {fadeSwitch("fade_out", outOn, "Out", true)}
                    {fadeSwitch("fade_in", inOn, "In", true)}
                    <span className="w-px h-3.5 bg-amber-950/30" />
                    {actions(true)}
                  </div>
                </div>
                <div className="h-full bg-amber-700 flex items-center justify-center text-[11px] font-mono font-medium text-white whitespace-nowrap overflow-hidden" style={{ width: `${inPct}%` }}>
                  {inPx >= 52 ? inLabel : ""}
                </div>
              </div>
            ) : (
              <div className="absolute inset-x-0 top-0 h-[5px] bg-amber-500 pointer-events-none" />
            )}

            {/* Fade handles: pills on the strip when wide, dots on the cap when narrow */}
            {showFadeHandles && (
              <>
                <div
                  onMouseDown={(e) => handleSelectionFadeHandleMouseDown(e, 'fade_out')}
                  style={{ left: `${outPct}%`, height: stripMode ? 22 : 14, top: stripMode ? 0 : 4 }}
                  className={`absolute w-3.5 -translate-x-1/2 cursor-ew-resize flex items-center justify-center z-50 pointer-events-auto group/fadeout ${outOn ? "" : "opacity-50"}`}
                  title={`Fade Out: ${fadeOutDurationMs}ms (drag horizontally)`}
                >
                  {stripMode
                    ? <div className="w-1 h-3.5 rounded-full bg-amber-100 group-hover/fadeout:bg-white group-hover/fadeout:scale-y-110 transition" />
                    : <div className="w-3.5 h-3.5 rounded-full bg-[#0b1015] border-2 border-white group-hover/fadeout:scale-125 transition-transform" />}
                </div>
                <div
                  onMouseDown={(e) => handleSelectionFadeHandleMouseDown(e, 'fade_in')}
                  style={{ left: `${100 - inPct}%`, height: stripMode ? 22 : 14, top: stripMode ? 0 : 4 }}
                  className={`absolute w-3.5 -translate-x-1/2 cursor-ew-resize flex items-center justify-center z-50 pointer-events-auto group/fadein ${inOn ? "" : "opacity-50"}`}
                  title={`Fade In: ${fadeInDurationMs}ms (drag horizontally)`}
                >
                  {stripMode
                    ? <div className="w-1 h-3.5 rounded-full bg-amber-100 group-hover/fadein:bg-white group-hover/fadein:scale-y-110 transition" />
                    : <div className="w-3.5 h-3.5 rounded-full bg-[#0b1015] border-2 border-white group-hover/fadein:scale-125 transition-transform" />}
                </div>
              </>
            )}

            {/* Edge lines */}
            <div className="absolute bottom-0 left-0 w-0.5 bg-rose-500 pointer-events-none" style={{ top: stripH }} />
            <div className="absolute bottom-0 right-0 w-0.5 bg-emerald-500 pointer-events-none" style={{ top: stripH }} />

            {/* Trim handles: centred on the edge when wide, tabs flipped outside when narrow */}
            <div
              onMouseDown={(e) => handleSelectionEdgeMouseDown(e, 'start')}
              className={`absolute left-0 w-3.5 cursor-ew-resize flex items-center z-40 group/edge pointer-events-auto ${stripMode ? "-translate-x-1/2 justify-center" : "-translate-x-full justify-end"}`}
              style={{ top: stripH, bottom: 0 }}
              title="Drag to trim selection start"
            >
              <div className={`h-7 bg-rose-500 group-hover/edge:bg-rose-400 transition ${stripMode ? "w-3 rounded-full" : "w-3.5 rounded-l-md"}`} />
            </div>
            <div
              onMouseDown={(e) => handleSelectionEdgeMouseDown(e, 'end')}
              className={`absolute right-0 w-3.5 cursor-ew-resize flex items-center z-40 group/edge pointer-events-auto ${stripMode ? "translate-x-1/2 justify-center" : "translate-x-full justify-start"}`}
              style={{ top: stripH, bottom: 0 }}
              title="Drag to trim selection end"
            >
              <div className={`h-7 bg-emerald-500 group-hover/edge:bg-emerald-400 transition ${stripMode ? "w-3 rounded-full" : "w-3.5 rounded-r-md"}`} />
            </div>

            {/* Start / end times (wide only) */}
            {stripMode && (
              <>
                <span className="absolute bottom-1 left-1.5 text-[10px] font-mono text-rose-300 bg-black/70 px-1 rounded pointer-events-none">{roundTo(selStart, 2)}s</span>
                <span className="absolute bottom-1 right-1.5 text-[10px] font-mono text-emerald-300 bg-black/70 px-1 rounded pointer-events-none">{roundTo(selEnd, 2)}s</span>
              </>
            )}

            {/* Docked callout for narrow selections */}
            {!stripMode && (
              <div
                onMouseDown={(e) => e.stopPropagation()}
                className={`absolute top-1/2 -translate-y-1/2 z-50 pointer-events-auto select-none flex items-center ${dockLeft ? "right-full mr-5 flex-row-reverse" : "left-full ml-5"}`}
                title={`${roundTo(selStart, 2)}s ➔ ${roundTo(selEnd, 2)}s`}
              >
                <div className="w-3 h-px bg-amber-400" />
                <div className="flex items-center gap-2 bg-[#080e22]/95 border border-amber-400/80 rounded-xl px-2 py-1 shadow-2xl whitespace-nowrap">
                  <span className="text-amber-300 font-mono font-medium text-xs">{roundTo(selDur, 2)}s</span>
                  <div className="w-px h-4 bg-amber-400/30" />
                  {fadeSwitch("fade_out", outOn, outOn ? outLabel : "out off", false)}
                  {fadeSwitch("fade_in", inOn, inOn ? inLabel : "in off", false)}
                  <div className="w-px h-4 bg-amber-400/30" />
                  {actions(false)}
                </div>
              </div>
            )}
          </div>
        );
      })()}

      {/* Master Playhead Needle */}
      <div
        ref={playheadRef}
        className="absolute top-0 bottom-0 w-0.5 bg-cyan-400 shadow-[0_0_10px_rgba(6,182,212,1)] z-40 pointer-events-none"
        style={{ left: 0 }}
      />
    </div>
  );
}

export const TrackWaveform = memo(TrackWaveformComponent);
