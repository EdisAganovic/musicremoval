import React, { useRef, useCallback, useEffect } from "react";

export function MinimapScrollbar({
  zoomLevel,
  timelineContainerRef
}) {
  const isDraggingThumb = useRef(false);
  const startX = useRef(0);
  const startScrollLeft = useRef(0);
  const barRef = useRef(null);
  const thumbRef = useRef(null);
  useEffect(() => {
    const container = timelineContainerRef.current;
    if (!container) return;
    const update = () => {
      if (!thumbRef.current) return;
      const width = Math.max(1, container.clientWidth / container.scrollWidth * 100);
      thumbRef.current.style.width = `${width}%`;
      thumbRef.current.style.left = `${container.scrollLeft / Math.max(1, container.scrollWidth - container.clientWidth) * (100 - width)}%`;
    };
    update();
    container.addEventListener('scroll', update, { passive: true });
    const observer = new ResizeObserver(update); observer.observe(container);
    if (container.firstElementChild) observer.observe(container.firstElementChild);
    return () => { container.removeEventListener('scroll', update); observer.disconnect(); };
  }, [timelineContainerRef, zoomLevel]);

  const thumbWidthPct = Math.max(1, 100 / zoomLevel);

  const handleScrollbarMouseDown = useCallback((e) => {
    const container = timelineContainerRef.current;
    if (!container) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const thumbWidth = thumbRef.current?.clientWidth || 0;
    const clickX = e.clientX - rect.left - thumbWidth / 2;
    const ratio = Math.max(0, Math.min(1, clickX / Math.max(1, rect.width - thumbWidth)));
    const maxScroll = container.scrollWidth - container.clientWidth;
    container.scrollLeft = ratio * maxScroll;
  }, [timelineContainerRef]);

  const handleThumbMouseDown = useCallback((e) => {
    e.stopPropagation();
    isDraggingThumb.current = true;
    startX.current = e.clientX;
    const container = timelineContainerRef.current;
    if (container) {
      startScrollLeft.current = container.scrollLeft;
    }

    const onMouseMove = (moveEvent) => {
      if (!isDraggingThumb.current || !timelineContainerRef.current || !barRef.current || !thumbRef.current) return;
      const dx = moveEvent.clientX - startX.current;
      const trackWidth = Math.max(1, barRef.current.clientWidth - thumbRef.current.clientWidth);
      const scrollRange = timelineContainerRef.current.scrollWidth - timelineContainerRef.current.clientWidth;
      const scrollDx = (dx / trackWidth) * scrollRange;
      timelineContainerRef.current.scrollLeft = startScrollLeft.current + scrollDx;
    };

    const onMouseUp = () => {
      isDraggingThumb.current = false;
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
    };

    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
  }, [timelineContainerRef]);

  if (zoomLevel <= 1.05) return null;

  return (
    <div
      ref={barRef}
      onMouseDown={handleScrollbarMouseDown}
      className="studio-minimap h-3 bg-[#060a14] border-t border-gray-800/80 relative cursor-pointer select-none"
    >
      <div
        ref={thumbRef}
        onMouseDown={handleThumbMouseDown}
        style={{
          width: `${thumbWidthPct}%`,
          left: 0,
          position: 'absolute'
        }}
        className="h-full bg-blue-600/40 hover:bg-blue-500/60 rounded-full border border-blue-400/40 cursor-grab active:cursor-grabbing transition-colors"
        title="Drag to scroll timeline view"
      />
    </div>
  );
}
