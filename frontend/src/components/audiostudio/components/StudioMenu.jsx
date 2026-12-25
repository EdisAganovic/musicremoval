import { useEffect, useRef } from 'react';
import { ChevronDown } from 'lucide-react';

// Dropdown used by the edit bar and Export. Closes on outside click, Escape, or
// (with closeOnPick) after a choice, and gives keyboard shortcuts back.
export function StudioMenu({ label, title, children, className = '', align = 'left', disabled = false, closeOnPick = false }) {
  const ref = useRef(null);
  const close = () => {
    const menu = ref.current;
    if (!menu?.open) return;
    menu.open = false;
    if (menu.contains(document.activeElement)) document.activeElement.blur();
  };
  useEffect(() => {
    const onPointer = (event) => { if (!ref.current?.contains(event.target)) close(); };
    const onKey = (event) => {
      if (event.key !== 'Escape' || !ref.current?.open) return;
      event.stopPropagation();
      close();
    };
    document.addEventListener('pointerdown', onPointer, true);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('pointerdown', onPointer, true);
      document.removeEventListener('keydown', onKey, true);
    };
  }, []);
  return <details ref={ref} className={`studio-menu ${className}`}>
    <summary title={title} aria-disabled={disabled} onClick={event => { if (disabled) event.preventDefault(); }}>
      {label}<ChevronDown size={12} />
    </summary>
    <div className={`studio-menu-panel studio-menu-${align}`} onClick={event => { if (closeOnPick && event.target.closest('button')) close(); }}>{children}</div>
  </details>;
}
