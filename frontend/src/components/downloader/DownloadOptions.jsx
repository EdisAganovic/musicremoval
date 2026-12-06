import { useEffect, useMemo, useState } from "react";
import { ChevronDown, Scissors, ListPlus, X, Loader2, AlertCircle } from "lucide-react";
import axios from "axios";
import { BACKEND_URL } from "../../config";
import { clipRange, extractLinks, formatBytes, formatClock } from "./downloadOptionsLogic.js";

const AUDIO_CHOICES = [
  { id: "original", label: "Original", hint: "Exactly as published, no re-encoding (best for separation)" },
  { id: "mp3", label: "MP3 320", hint: "Small and works everywhere" },
  { id: "flac", label: "FLAC", hint: "Lossless copy, larger files" },
  { id: "wav", label: "WAV", hint: "Uncompressed, largest files" },
];

const fieldClass = "h-8 rounded-lg border border-white/10 bg-dark-800 px-2.5 text-xs text-white outline-none focus:border-primary-500/60";

export const DownloadOptions = ({ format, opts, setOpts, videoInfo }) => {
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

      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex items-center gap-1.5 text-xs font-bold text-gray-400 hover:text-white cursor-pointer"
      >
        <ChevronDown className={`h-3.5 w-3.5 transition ${open ? "rotate-180" : ""}`} />
        More options
        <span className="font-normal text-gray-600">
          {[opts.embed ? "tags" : null, opts.nameMode !== "default" ? "custom name" : null, clip.active ? "clip" : null].filter(Boolean).join(" · ")}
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

          <div className="space-y-2">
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
        </div>
      )}
    </div>
  );
};

export const BulkLinksPanel = ({ initialText, onClose, onAdd }) => {
  const [text, setText] = useState(initialText || "");
  const [found, setFound] = useState({});
  const [busy, setBusy] = useState(false);
  const links = useMemo(() => extractLinks(text), [text]);

  useEffect(() => {
    if (!links.length) {
      setFound({});
      return undefined;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      axios
        .post(`${BACKEND_URL}/api/download/check`, { urls: links })
        .then((res) => !cancelled && setFound(res.data?.found || {}))
        .catch(() => {});
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [links]);

  const fresh = links.filter((l) => !found[l]);

  const add = async () => {
    setBusy(true);
    await onAdd(links);
    setBusy(false);
  };

  return (
    <section className="rounded-2xl border border-primary-500/30 bg-dark-900/80 p-4 shadow-xl" aria-label="Add many links">
      <div className="mb-2 flex items-center justify-between">
        <p className="flex items-center gap-2 text-[10px] font-black uppercase tracking-widest text-gray-500">
          <ListPlus className="h-3.5 w-3.5" /> Add many links
        </p>
        <button type="button" onClick={onClose} className="grid h-7 w-7 place-items-center rounded-md text-gray-400 hover:bg-white/10 cursor-pointer" aria-label="Close">
          <X className="h-4 w-4" />
        </button>
      </div>
      <textarea
        autoFocus
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={5}
        placeholder="Paste links here, one per line"
        className="w-full rounded-lg border border-white/10 bg-dark-800 p-3 font-mono text-xs text-white outline-none focus:border-primary-500/60"
      />
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs text-gray-400">
          {links.length === 0
            ? "No links found yet."
            : `${links.length} link${links.length > 1 ? "s" : ""}${links.length - fresh.length ? ` · ${links.length - fresh.length} already in your library, skipped` : ""}`}
        </span>
        <button
          type="button"
          onClick={add}
          disabled={busy || fresh.length === 0}
          className="flex h-9 items-center gap-2 rounded-lg bg-primary-600 px-4 text-sm font-bold text-white hover:bg-primary-500 disabled:opacity-40 cursor-pointer"
        >
          {busy && <Loader2 className="h-4 w-4 animate-spin" />}
          Add {fresh.length || ""} to queue
        </button>
      </div>
    </section>
  );
};
