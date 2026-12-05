// Strips playlist and tracking parameters from YouTube links, keeping only the video.
// Returns { url, removed } where `removed` lists the dropped parameter names.
// Non-YouTube links, pure playlist links and unparsable text are returned unchanged.
export function cleanYouTubeUrl(raw) {
  const text = (raw || "").trim();
  const unchanged = { url: raw, removed: [] };
  let u;
  try {
    u = new URL(text);
  } catch {
    return unchanged;
  }
  const host = u.hostname.toLowerCase().replace(/^(www\.|m\.)/, "");
  const params = [...u.searchParams.keys()];

  if (host === "youtu.be") {
    const id = u.pathname.split("/").filter(Boolean)[0];
    if (!id || params.length === 0) return unchanged;
    return { url: `https://youtu.be/${id}`, removed: [...new Set(params)] };
  }

  if (host === "youtube.com" || host === "music.youtube.com") {
    const base = `${u.protocol}//${u.hostname}`;
    if (u.pathname === "/watch") {
      const v = u.searchParams.get("v");
      if (!v) return unchanged;
      const removed = [...new Set(params.filter((p) => p !== "v"))];
      if (removed.length === 0) return unchanged;
      return { url: `${base}/watch?v=${v}`, removed };
    }
    if (/^\/(shorts|live|embed)\/[^/]+/.test(u.pathname) && params.length > 0) {
      return { url: `${base}${u.pathname}`, removed: [...new Set(params)] };
    }
  }
  return unchanged;
}
