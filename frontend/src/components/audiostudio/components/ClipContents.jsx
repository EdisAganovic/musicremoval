import { useEffect, useRef } from 'react';
import { trackClips, clipSilenceRegions } from '../utils/clipEdits';
import { useLanguage } from '../../../i18n/LanguageContext';

function ClipWave({ clip, peaks, color, buffer }) {
  const ref = useRef(null);
  useEffect(() => {
    const canvas = ref.current;
    const container = canvas.closest('.studio-timeline');
    let frame;
    const channels = buffer ? Array.from({ length: Math.min(2, buffer.numberOfChannels) }, (_, i) => buffer.getChannelData(i)) : [];
    const draw = () => {
      const rect = canvas.parentElement.getBoundingClientRect();
      const viewport = container?.getBoundingClientRect();
      const mixer = container?.querySelector('.studio-mixer-heading')?.offsetWidth || 0;
      const fromPx = Math.max(0, (viewport?.left || 0) + mixer - rect.left);
      const toPx = Math.min(rect.width, (viewport?.right || window.innerWidth) - rect.left);
      const width = Math.max(0, Math.ceil(toPx - fromPx));
      const height = canvas.clientHeight;
      const ratio = window.devicePixelRatio || 1;
      canvas.style.left = `${fromPx}px`; canvas.style.width = `${width}px`;
      canvas.width = width * ratio; canvas.height = height * ratio;
      const ctx = canvas.getContext('2d'); ctx.scale(ratio, ratio);
      if (!width || !peaks?.min?.length) return;
      ctx.fillStyle = color || '#60a5fa';
      const size = peaks.min.length;
      const samplesPerPixel = buffer ? buffer.sampleRate * clip.duration / rect.width : Infinity;
      for (let x = 0; x < width; x++) {
        const start = clip.source_start + (fromPx + x) / rect.width * clip.duration;
        const end = clip.source_start + (fromPx + x + 1) / rect.width * clip.duration;
        let min = 0, max = 0;
        if (channels.length && samplesPerPixel < 256) {
          const from = Math.floor(start * buffer.sampleRate);
          const to = Math.min(buffer.length, Math.max(from + 1, Math.ceil(end * buffer.sampleRate)));
          for (const channel of channels) for (let i = Math.max(0, from); i < to; i++) { min = Math.min(min, channel[i]); max = Math.max(max, channel[i]); }
        } else {
          const from = Math.floor(start / clip.source_duration * size);
          const to = Math.min(size, Math.max(from + 1, Math.ceil(end / clip.source_duration * size)));
          for (let i = Math.max(0, from); i < to; i++) { min = Math.min(min, peaks.min[i]); max = Math.max(max, peaks.max[i]); }
        }
        ctx.fillRect(x, height / 2 - max * height * .45, 1, Math.max(1, (max - min) * height * .45));
      }
    };
    draw();
    const schedule = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(draw); };
    const observer = new ResizeObserver(schedule); observer.observe(canvas.parentElement);
    if (container) { observer.observe(container); container.addEventListener('scroll', schedule, { passive: true }); }
    return () => { observer.disconnect(); cancelAnimationFrame(frame); container?.removeEventListener('scroll', schedule); };
  }, [clip, peaks, color, buffer]);
  return <canvas ref={ref} className="absolute bottom-0 h-[calc(100%-22px)] pointer-events-none" />;
}

export function ClipContents({ track, duration, peaks, buffers, editor }) {
  const { t } = useLanguage();
  const clips = trackClips(track, editor.sourceDurationFor(track));
  // Legacy tracks still draw their silence as track cuts; clip tracks keep it on the clips.
  const silence = Array.isArray(track.clips) ? clips.flatMap(clipSilenceRegions) : [];
  return [...clips.map(clip => {
    const selected = editor.selectedClip?.trackId === track.id && editor.selectedClip?.clipId === clip.id;
    return <div key={clip.id} className={`studio-audio-clip ${selected ? 'studio-audio-clip-selected' : ''}`}
      style={{ left: `${clip.start / duration * 100}%`, width: `${clip.duration / duration * 100}%`, '--clip-color': track.color || '#60a5fa' }}>
      <ClipWave clip={clip} peaks={peaks[clip.source_track_id]} buffer={buffers?.[clip.source_track_id]} color={track.color} />
      <div className="studio-clip-header" title={t('st.clips.moveHint')}
        onMouseDown={e => editor.drag(e, track.id, clip)}
        onClick={e => { e.stopPropagation(); editor.selectClip(track.id, clip.id); }}>
        <span>{track.name}</span><span>{clip.duration.toFixed(2)}s</span>
      </div>
      <div role="separator" aria-orientation="vertical" aria-label={t('st.clips.trimStart')} title={t('st.clips.trimStart')}
        className="studio-clip-trim studio-clip-trim-start" onMouseDown={e => editor.drag(e, track.id, clip, 'start')} />
      <div role="separator" aria-orientation="vertical" aria-label={t('st.clips.trimEnd')} title={t('st.clips.trimEnd')}
        className="studio-clip-trim studio-clip-trim-end" onMouseDown={e => editor.drag(e, track.id, clip, 'end')} />
      {(clip.fade_in_ms > 0 || clip.fade_out_ms > 0) && <div className="absolute inset-0 pointer-events-none overflow-hidden">
        <div className="absolute inset-y-0 left-0 bg-white/15" style={{ width: `${Math.min(50, (clip.fade_in_ms || 0) / 10 / clip.duration)}%`, clipPath: 'polygon(0 0, 100% 100%, 0 100%)' }} />
        <div className="absolute inset-y-0 right-0 bg-white/15" style={{ width: `${Math.min(50, (clip.fade_out_ms || 0) / 10 / clip.duration)}%`, clipPath: 'polygon(100% 0, 100% 100%, 0 100%)' }} />
      </div>}
    </div>;
  }), ...silence.map((region, index) => (
    <div key={`silence_${region.id}_${index}`} className="studio-clip-silence"
      style={{ left: `${region.start / duration * 100}%`, width: `${(region.end - region.start) / duration * 100}%` }}
      title={t('st.clips.silencedTitle')}>
      <button type="button" onMouseDown={e => e.stopPropagation()}
        onClick={e => { e.stopPropagation(); editor.removeSilence(track.id, region.clipId, region.id); }}>
        {t('st.clips.removeSilence')}
      </button>
    </div>
  ))];
}
