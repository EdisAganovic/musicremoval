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


def build_outtmpl(output_dir: str, template, section) -> str:
    """yt-dlp output template. The optional name template may use {title} {channel} {date} {id}."""
    name = (template or "").strip()
    if name:
        name = re.sub(r"[\\/]+", "-", name)  # a name, never a folder path
        name = name.replace("%", "")  # no raw yt-dlp fields
        name = re.sub(r"\{(\w+)\}", lambda m: _TOKENS.get(m.group(1).lower(), ""), name)
        name = name.replace("..", ".").strip()
    if not name:
        name = "%(title)s"
    if section:
        name += f" [clip {_clock(section[0])}-{_clock(section[1])}]"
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


def friendly_error(message: str) -> str:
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
    if "unsupported url" in low:
        return "This link is not supported."
    if "timed out" in low or "timeout" in low or "connection" in low or "network" in low:
        return "The connection dropped. Check your internet and try again."
    return (message or "Download failed")[:140]
