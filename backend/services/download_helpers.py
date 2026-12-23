"""
Small helpers for the downloader: duplicate detection, file naming, clip names and plain-English errors.
"""
import os
import re
import urllib.parse

_YT_ID = re.compile(r"(?:v=|youtu\.be/|/shorts/|/embed/)([A-Za-z0-9_-]{11})")


def video_key(url: str) -> str:
    """A stable key for a link: the YouTube video id, or the cleaned-up address for other sites."""
    if not url:
        return ""
    match = _YT_ID.search(url)
    if match:
        return f"yt:{match.group(1)}"
    try:
        parsed = urllib.parse.urlparse(url.strip())
        host = parsed.netloc.lower().replace("www.", "")
        return f"{host}{parsed.path.rstrip('/')}?{parsed.query}".rstrip("?")
    except ValueError:
        return url.strip().lower()


def find_existing(url: str):
    """The library entry (with its file still on disk) that was downloaded from this link, or None."""
    key = video_key(url)
    if not key:
        return None
    from config import get_full_library
    for item in get_full_library():
        if not isinstance(item, dict) or item.get("format") == "separation":
            continue
        if (item.get("download_info") or {}).get("clip"):
            continue  # a saved clip is not the whole video
        source = item.get("source_url") or item.get("url")
        if not source or video_key(source) != key:
            continue
        files = item.get("result_files") or []
        if files and files[0] and os.path.exists(files[0]):
            return {
                "task_id": item.get("task_id"),
                "path": files[0],
                "title": item.get("title") or os.path.basename(files[0]),
            }
    return None


SEPARATION_MODELS = ("both", "roformer", "tiger", "demucs", "spleeter")


def parse_separation_model(options):
    """Model to separate with after the download; Spleeter + Demucs unless another known one was chosen."""
    model = (options or {}).get("separation_model")
    return model if model in SEPARATION_MODELS else "both"


MAX_HEIGHTS = (4320, 2160, 1440, 1080, 720, 480, 360, 240, 144)


def parse_max_height(options):
    """Highest video height the user allows (e.g. 1080), or None for the best available."""
    try:
        value = int((options or {}).get("max_height") or 0)
    except (TypeError, ValueError):
        return None
    return value if value in MAX_HEIGHTS else None


def parse_section(options):
    """(start, end) in seconds from the options, or None when no valid clip was asked for."""
    section = (options or {}).get("section")
    if not isinstance(section, dict):
        return None
    try:
        start = float(section.get("start") or 0)
        end = float(section.get("end"))
    except (TypeError, ValueError):
        return None
    if start < 0 or end <= start:
        return None
    return start, end


def _clock(seconds: float) -> str:
    s = int(round(seconds))
    h, rest = divmod(s, 3600)
    m, sec = divmod(rest, 60)
    if h:
        return f"{h}h{m:02d}m{sec:02d}s"
    return f"{m}m{sec:02d}s"


_TOKENS = {
    "title": "%(title)s",
    "channel": "%(channel,uploader)s",
    "date": "%(upload_date>%Y-%m-%d)s",
    "id": "%(id)s",
}


def build_outtmpl(output_dir: str, template, section, track=None) -> str:
    """yt-dlp output template. The optional name template may use {title} {channel} {date} {id}.

    track: playlist position; the file name then starts with it ("03 - Title") so files sort in playlist order.
    """
    name = (template or "").strip()
    if name:
        name = re.sub(r"[\\/]+", "-", name)  # a name, never a folder path
        name = re.sub(r'[<>:"|?*]', "", name)  # strip Windows-illegal chars
        name = name.replace("%", "")  # no raw yt-dlp fields
        name = re.sub(r"\{(\w+)\}", lambda m: _TOKENS.get(m.group(1).lower(), ""), name)
        name = re.sub(r"\.{2,}", ".", name).strip()
    if not name:
        name = "%(title)s"
    if section:
        name += f" [clip {_clock(section[0])}-{_clock(section[1])}]"
    try:
        track = int(track) if track not in (None, "") else None
    except (TypeError, ValueError):
        track = None
    if track and track > 0:
        name = f"{track:02d} - {name}"
    return os.path.join(output_dir, name + ".%(ext)s")


# Problems that will not go away by trying again
_PERMANENT = (
    "private video", "video unavailable", "this video is unavailable", "sign in to confirm",
    "age-restricted", "age restricted", "members-only", "members only", "copyright",
    "unsupported url", "is not a valid url", "no video formats", "live event will begin",
    "premieres in", "cancelled", "removed by the uploader", "account associated with this video has been terminated",
)


def is_permanent_error(message: str) -> bool:
    low = (message or "").lower()
    return any(p in low for p in _PERMANENT)


_ANSI = __import__("re").compile(r"\x1b\[[0-9;]*[A-Za-z]")


def strip_ansi(text) -> str:
    """yt-dlp colours its errors for the terminal; drop those codes before showing them in the app."""
    return _ANSI.sub("", str(text or ""))


def friendly_error(message: str) -> str:
    message = strip_ansi(message)
    low = (message or "").lower()
    if "private video" in low:
        return "This video is private."
    if "sign in to confirm" in low or "age" in low and "restrict" in low:
        return "YouTube wants a sign-in for this video (age limit or bot check). Refresh data/cookies.txt and try again."
    if "members" in low and "only" in low:
        return "This video is for channel members only."
    if "copyright" in low:
        return "This video is blocked for copyright reasons."
    if "unavailable" in low or "removed" in low:
        return "This video is no longer available."
    if "429" in low or "too many requests" in low:
        return "YouTube is limiting requests right now. Wait a few minutes, or turn on the random delay in the queue."
    if "live event" in low or "premieres in" in low:
        return "This is a live stream or premiere that has not finished yet."
    if "playlist does not exist" in low:
        return "This playlist does not exist, or it is private."
    if "unsupported url" in low:
        return "This link is not supported."
    if "timed out" in low or "timeout" in low or "connection" in low or "network" in low:
        return "The connection dropped. Check your internet and try again."
    return (message or "Download failed")[:140]


def separation_kwargs(options):
    """Settings for the Separation queue: the chosen model plus a saved preset's options, if one was picked."""
    preset = (options or {}).get("separation") or {}
    out = {
        "model": parse_separation_model(options),
        "skip_video_encoding": bool(preset.get("skip_video_encoding", False)),
        "resolution": str(preset.get("resolution") or "1080p"),
        "remove_silence": bool(preset.get("remove_silence", False)),
        "super_keyframe": bool(preset.get("super_keyframe", False)),
        "skip_docker_image": bool(preset.get("skip_docker_image", True)),
    }
    if preset.get("roformer_model"):
        out["roformer_model"] = str(preset["roformer_model"])
    if preset.get("tiger_target"):
        out["tiger_target"] = str(preset["tiger_target"])
    try:
        if preset.get("tiger_overlap") is not None:
            out["tiger_overlap"] = int(preset["tiger_overlap"])
    except (TypeError, ValueError):
        pass
    return out


def same_version(a, b) -> bool:
    """2026.3.17 and 2026.03.17 are the same yt-dlp release."""
    def parts(v):
        try:
            return tuple(int(x) for x in str(v).strip().split("."))
        except ValueError:
            return (str(v).strip(),)
    return parts(a) == parts(b)


# YouTube sign-in cookies that matter for age limits and bot checks
_YT_AUTH_COOKIES = ("SID", "__Secure-1PSID", "__Secure-3PSID", "LOGIN_INFO", "SAPISID")


def cookie_status(path, now=None):
    """"missing", "expired" or "ok" for a Netscape cookies.txt, with when the sign-in cookies run out."""
    import time as _time
    now = now or _time.time()
    if not os.path.exists(path):
        return {"state": "missing"}
    expiries = []
    try:
        with open(path, encoding="utf-8", errors="replace") as fh:
            for line in fh:
                if line.startswith("#HttpOnly_"):
                    line = line[len("#HttpOnly_"):]
                elif line.startswith("#") or not line.strip():
                    continue
                cols = line.rstrip("\n").split("\t")
                if len(cols) < 7 or "youtube.com" not in cols[0]:
                    continue
                if cols[5] in _YT_AUTH_COOKIES:
                    try:
                        expiry = int(cols[4])
                        expiries.append(expiry // 1000 if expiry > 10**11 else expiry)  # some exporters write milliseconds
                    except ValueError:
                        pass
    except OSError:
        return {"state": "missing"}
    modified = os.path.getmtime(path)
    if not expiries:
        return {"state": "no_login", "modified": modified}
    # 0 = session cookie; it lasts as long as the browser session it came from
    lasting = [e for e in expiries if e == 0 or e > now]
    if not lasting:
        return {"state": "expired", "expires": max(expiries), "modified": modified}
    timed = [e for e in lasting if e > 0]
    return {"state": "ok", "expires": min(timed) if timed else None, "modified": modified}
