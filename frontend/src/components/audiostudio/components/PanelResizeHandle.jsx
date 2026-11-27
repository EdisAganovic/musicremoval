import { useEffect, useRef } from "react";

export function PanelResizeHandle({ label, value, min, max, onChange }) {
  const drag = useRef(null);
  const frame = useRef(null);
  useEffect(() => () => cancelAnimationFrame(frame.current), []);
  const resize = (event) => Math.max(min, Math.min(max, drag.current.width + event.clientX - drag.current.x));
  return <div className="studio-panel-resizer" role="separator" aria-label={label} aria-orientation="vertical" aria-valuemin={min} aria-valuemax={max} aria-valuenow={value} tabIndex={0}
    title={`${label}: drag or use arrow keys`}
    onKeyDown={event => {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      event.preventDefault();
      onChange(Math.max(min, Math.min(max, value + (event.key === "ArrowRight" ? 10 : -10))));
    }}
    onPointerDown={event => {
      if (event.button !== 0) return;
      event.preventDefault();
      drag.current = { x: event.clientX, width: value };
      event.currentTarget.setPointerCapture(event.pointerId);
    }}
    onPointerMove={event => {
      if (!drag.current) return;
      const width = resize(event);
      cancelAnimationFrame(frame.current);
      frame.current = requestAnimationFrame(() => onChange(width));
    }}
    onPointerUp={event => {
      if (!drag.current) return;
      cancelAnimationFrame(frame.current);
      onChange(resize(event));
      drag.current = null;
    }}
    onLostPointerCapture={() => { drag.current = null; }}
    onPointerCancel={() => { cancelAnimationFrame(frame.current); drag.current = null; }}
  />;
}
