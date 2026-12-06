import { useState } from "react";
import { ChevronDown, Scissors, ListPlus, X, Loader2, AlertCircle } from "lucide-react";
import { clipRange, formatBytes, formatClock } from "./downloadOptionsLogic.js";

const AUDIO_CHOICES = [
  { id: "original", label: "Original", hint: "Exactly as published, no re-encoding (best for separation)" },
  { id: "mp3", label: "MP3 320", hint: "Small and works everywhere" },
  { id: "flac", label: "FLAC", hint: "Lossless copy, larger files" },
  { id: "wav", label: "WAV", hint: "Uncompressed, largest files" },
];

const fieldClass = "h-8 rounded-lg border border-white/10 bg-dark-800 px-2.5 text-xs text-white outline-none focus:border-primary-500/60";

export const DownloadOptions = ({ format, opts, setOpts, videoInfo, hideClip = false }) => {
  const [open, setOpen] = useState(false);
  const duration = videoInfo?.duration_seconds || 0;
  const clip = clipRange(opts, duration);
  const estimates = videoInfo?.audio_estimates || {};

  return (
    <div className="mt-3 space-y-2">
      {format === "audio" && (
        <div role="group" aria-label="Audio format" className="flex flex-wrap items-center gap-1.5">
          <span className="pr-1 text-[10px] font-black uppercase tracking-widest text-gray-500">Audio format</span>
          {AUDIO_CHOICES.map((choice) => {
            const active = opts.audioFormat === choice.id;
            const size = estimates[choice.id];
            return (
              <button
                key={choice.id}
                type="button"
                onClick={() => setOpts({ audioFormat: choice.id })}
                aria-pressed={active}
                title={choice.hint}
                className={`flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-bold transition cursor-pointer ${
                  active ? "border-primary-400/60 bg-primary-500/20 text-primary-100" : "border-white/10 bg-dark-800 text-gray-400 hover:text-white"
                }`}
              >
                {choice.label}
                {size ? <span className="font-mono text-[10px] text-gray-500">~{formatBytes(size)}</span> : null}
              </button>
            );
          })}
        </div>
      )}

      {!hideClip && (
      <div className="space-y-2 rounded-xl border border-white/5 bg-dark-800/50 p-3">
        <label className="flex items-center gap-2 text-xs text-gray-300">
          <input type="checkbox" checked={opts.clipOn} onChange={(e) => setOpts({ clipOn: e.target.checked })} className="accent-primary-500" />
          <Scissors className="h-3.5 w-3.5 text-gray-400" />
          Download only a part
        </label>
        {opts.clipOn && (
          <div className="flex flex-wrap items-center gap-2 pl-6">
            <input value={opts.clipStart} onChange={(e) => setOpts({ clipStart: e.target.value })} placeholder="From 0:00" className={`${fieldClass} w-24`} aria-label="Clip start" />
            <span className="text-xs text-gray-500">to</span>
            <input value={opts.clipEnd} onChange={(e) => setOpts({ clipEnd: e.target.value })} placeholder={duration ? `To ${formatClock(duration)}` : "To 2:30"} className={`${fieldClass} w-24`} aria-label="Clip end" />
            {clip.error ? (
              <span className="flex items-center gap-1 text-[11px] text-amber-300"><AlertCircle className="h-3 w-3" />{clip.error}</span>
            ) : (
              <span className="text-[11px] text-gray-500">{formatClock(clip.end - clip.start)} long. Saved as its own file, so the full video stays untouched.</span>
            )}
          </div>
        )}
      </div>
      )}

      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex items-center gap-1.5 text-xs font-bold text-gray-400 hover:text-white cursor-pointer"
      >
        <ChevronDown className={`h-3.5 w-3.5 transition ${open ? "rotate-180" : ""}`} />
        More options
        <span className="font-normal text-gray-600">
          {[opts.embed ? "tags" : null, opts.nameMode !== "default" ? "custom name" : null].filter(Boolean).join(" · ")}
        </span>
      </button>

      {open && (
        <div className="space-y-3 rounded-xl border border-white/5 bg-dark-800/50 p-3">
          <label className="flex items-start gap-2 text-xs text-gray-300">
            <input type="checkbox" checked={opts.embed} onChange={(e) => setOpts({ embed: e.target.checked })} className="mt-0.5 accent-primary-500" />
            <span>
              Save title, artist and chapters inside the file
              <span className="block text-[11px] text-gray-500">
                Cover art is added to MP3 files. Video files get title, artist and chapters.
              </span>
            </span>
          </label>

          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[10px] font-black uppercase tracking-widest text-gray-500">File name</span>
            <select value={opts.nameMode} onChange={(e) => setOpts({ nameMode: e.target.value })} className={fieldClass}>
              <option value="default">Video title (default)</option>
              <option value="channel_title">Channel - Title</option>
              <option value="date_title">Date - Title</option>
              <option value="custom">Custom…</option>
            </select>
            {opts.nameMode === "custom" && (
              <input
                value={opts.nameCustom}
                onChange={(e) => setOpts({ nameCustom: e.target.value })}
                placeholder="{channel} - {title}"
                className={`${fieldClass} w-56`}
                aria-label="Custom file name"
                title="You can use {title}, {channel}, {date} and {id}"
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export const SupportedSites = () => (
  <p className="mt-2 rounded-lg border border-amber-500/20 bg-amber-500/10 px-3 py-2 text-[11px] leading-relaxed text-amber-200/90">
    Works with YouTube, Facebook, X, Instagram, TikTok, Pinterest, Reddit, Vimeo, Dailymotion, Twitch, SoundCloud, Bandcamp and 1,800+ more sites.
    <br />
    Not possible: Spotify, Netflix and other DRM services. Private or login-only posts may need a cookies file.
  </p>
);

// Many links, after Analyze: one row per link, then a single "Add to queue" button
export const BatchPanel = ({ rows, format, setFormat, opts, setOpts, onRemove, onAdd, busy, analyzing }) => {
  const ready = rows.filter((r) => r.state === "ok");
  const skipped = rows.filter((r) => r.state === "dup").length;
  const failed = rows.filter((r) => r.state === "error").length;
  const badge = {
    loading: ["Checking…", "text-gray-400"],
    ok: ["Ready", "text-emerald-300"],
    dup: ["Already in your library, skipped", "text-amber-300"],
    error: ["Problem", "text-red-300"],
  };
  return (
    <section className="rounded-2xl border border-white/10 bg-dark-900/60 p-4 shadow-xl" aria-label="Links to download">
      <p className="mb-3 flex items-center gap-2 text-[10px] font-black uppercase tracking-widest text-gray-500">
        <ListPlus className="h-3.5 w-3.5" /> {rows.length} links
      </p>
      <ul className="max-h-72 space-y-1.5 overflow-y-auto pr-1">
        {rows.map((row) => (
          <li key={row.url} className="flex items-center gap-3 rounded-lg bg-dark-800/70 px-3 py-2">
            {row.thumbnail ? <img src={row.thumbnail} alt="" className="h-9 w-14 shrink-0 rounded object-cover" /> : <div className="h-9 w-14 shrink-0 rounded bg-dark-700" />}
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-semibold text-gray-200" title={row.title || row.url}>{row.title || row.url}</p>
              <p className={`truncate text-[11px] ${badge[row.state][1]}`} title={row.note || ""}>
                {row.state === "loading" && <Loader2 className="mr-1 inline h-3 w-3 animate-spin" />}
                {row.state === "error" ? row.note || badge.error[0] : badge[row.state][0]}
                {row.state === "ok" && row.duration ? <span className="text-gray-500"> · {row.duration}{row.uploader ? ` · ${row.uploader}` : ""}</span> : null}
              </p>
            </div>
            <button type="button" onClick={() => onRemove(row.url)} className="grid h-7 w-7 shrink-0 place-items-center rounded-md text-gray-400 hover:bg-red-600/20 hover:text-red-300 cursor-pointer" aria-label="Remove this link">
              <X className="h-4 w-4" />
            </button>
          </li>
        ))}
      </ul>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <div className="grid grid-cols-2 gap-1 rounded-xl bg-dark-800 p-1">
          <button type="button" onClick={() => setFormat("audio")} className={`rounded-lg px-3 py-1.5 text-xs font-bold cursor-pointer ${format === "audio" ? "bg-primary-600 text-white" : "text-gray-400 hover:text-white"}`}>Audio</button>
          <button type="button" onClick={() => setFormat("video")} className={`rounded-lg px-3 py-1.5 text-xs font-bold cursor-pointer ${format === "video" ? "bg-primary-600 text-white" : "text-gray-400 hover:text-white"}`}>MP4 Video</button>
        </div>
      </div>
      <DownloadOptions format={format} opts={opts} setOpts={setOpts} videoInfo={null} hideClip />

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-white/5 pt-3">
        <span className="text-xs text-gray-400">
          {analyzing ? "Checking your links…" : `${ready.length} ready${skipped ? ` · ${skipped} skipped` : ""}${failed ? ` · ${failed} with a problem` : ""}`}
        </span>
        <button
          type="button"
          onClick={onAdd}
          disabled={busy || analyzing || ready.length === 0}
          className="flex h-9 items-center gap-2 rounded-lg bg-primary-600 px-4 text-sm font-bold text-white hover:bg-primary-500 disabled:opacity-40 cursor-pointer"
        >
          {busy && <Loader2 className="h-4 w-4 animate-spin" />}
          Add {ready.length || ""} to queue
        </button>
      </div>
    </section>
  );
};
