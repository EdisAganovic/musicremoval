import { useState, useEffect, useRef } from "react";
import { SILENT_LEVELS, channelActivity, meterPercent } from "../utils/channelLevels";

const dbLabel = db => Number.isFinite(db) ? `${db.toFixed(1)}` : "−∞";

export function VuMeter({ levelsRef, isActive = true, isPlaying = false, label = "Master" }) {
  const [levels, setLevels] = useState(SILENT_LEVELS);
  const containerRef = useRef(null);

  useEffect(() => {
    let visible = true;
    const observer = new IntersectionObserver(entries => { visible = entries[0].isIntersecting; });
    if (containerRef.current) observer.observe(containerRef.current);
    const update = () => {
      if (!visible || document.hidden || !isActive) return;
      setLevels(isPlaying ? levelsRef.current || SILENT_LEVELS : SILENT_LEVELS);
    };
    update();
    const timer = isActive ? setInterval(update, 100) : null;
    return () => { clearInterval(timer); observer.disconnect(); };
  }, [levelsRef, isActive, isPlaying]);

  const display = isActive && isPlaying ? levels : SILENT_LEVELS;
  const activity = channelActivity(display);
  const single = activity === "Left only" || activity === "Right only";
  return <div ref={containerRef} className="studio-channel-meter" role="group" aria-label={`${label} channel levels`} title="Output after level, mute, solo, cuts and pan. Bars show RMS; numbers show sample peaks in dBFS. Activity threshold: −60 dBFS.">
    <div className="studio-channel-meter-heading"><span>Stereo output</span><span className={single ? "studio-channel-warning" : ""}>{isPlaying ? activity : "Stopped"}</span></div>
    {[['L', display.l, display.peakL], ['R', display.r, display.peakR]].map(([channel, rms, peak]) => <div className="studio-channel-meter-row" key={channel}>
      <span>{channel}</span>
      <div role="meter" aria-label={`${label} ${channel === 'L' ? 'left' : 'right'} RMS level`} aria-valuemin={-60} aria-valuemax={0} aria-valuenow={Math.max(-60, Math.min(0, Number.isFinite(rms) ? rms : -60))} aria-valuetext={`${dbLabel(rms)} dBFS`} className="studio-channel-bar"><i style={{ width: `${meterPercent(rms)}%` }} /></div>
      <span className={peak >= 0 ? "studio-channel-clip" : ""}>{peak >= 0 ? "CLIP" : dbLabel(peak)}</span>
    </div>)}
    <div className="studio-channel-scale"><span>−60</span><span>−30</span><span>0 dBFS</span></div>
  </div>;
}
