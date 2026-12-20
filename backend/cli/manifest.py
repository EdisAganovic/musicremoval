"""Input discovery, settings-identity resume ledger, collision-safe paths, and JSON output helpers."""
from contextlib import contextmanager
import hashlib
import json
import os
import sys
import tempfile

VIDEO_EXTENSIONS = ('.mp4', '.mkv', '.mov', '.avi', '.flv', '.webm', '.wmv')
AUDIO_EXTENSIONS = ('.mp3', '.wav', '.flac', '.aac', '.ogg', '.m4a', '.wma')
MEDIA_EXTENSIONS = VIDEO_EXTENSIONS + AUDIO_EXTENSIONS

RESUME_LEDGER_FILENAME = ".demucspleeter_manifest.json"


def validate_output_dir(output_dir: str | None) -> str:
    if not output_dir or not str(output_dir).strip():
        raise ValueError("--output-dir / --output is required")
    abs_dir = os.path.abspath(str(output_dir).strip())
    if os.path.exists(abs_dir) and not os.path.isdir(abs_dir):
        raise ValueError(f"Output path '{abs_dir}' exists and is not a directory")
    return abs_dir


def _path_key(path: str) -> str:
    return os.path.normcase(os.path.realpath(path))


def validate_manifest_path(path: str | None, *inputs: str) -> None:
    if path is None:
        return
    if not path.strip() or os.path.isdir(path):
        raise ValueError(f"--manifest requires a file path: {path!r}")
    target = _path_key(path)
    if os.path.basename(target) in (RESUME_LEDGER_FILENAME, RESUME_LEDGER_FILENAME + ".tmp"):
        raise ValueError("--manifest cannot overwrite the resume ledger")
    if target.lower().endswith(MEDIA_EXTENSIONS):
        raise ValueError("--manifest cannot use a media file path")
    for source in inputs:
        if source and (target == _path_key(source) or (
            os.path.exists(path) and os.path.exists(source) and os.path.samefile(path, source)
        )):
            raise ValueError(f"--manifest conflicts with input: {source}")


def collect_input_files(files: list[str] | None = None, folder: str | None = None, recursive: bool = False,
                        *, output_dir: str | None = None) -> list[str]:
    """Validate and collect absolute input media paths before any heavy imports."""
    if files and folder:
        raise ValueError("Specify either --file or --folder, not both")
    if not files and not folder:
        raise ValueError("One of --file or --folder is required")

    collected: list[str] = []
    seen: set[str] = set()

    if files:
        if recursive:
            raise ValueError("--recursive can only be used with --folder")
        for f_path in files:
            if not f_path or not str(f_path).strip():
                raise ValueError("Empty --file path provided")
            abs_p = os.path.abspath(f_path)
            if not os.path.exists(abs_p):
                raise FileNotFoundError(f"Input file not found: '{abs_p}'")
            if not os.path.isfile(abs_p):
                raise ValueError(f"Input path is not a file: '{abs_p}'")
            norm = os.path.normcase(abs_p)
            if norm not in seen:
                seen.add(norm)
                collected.append(abs_p)
        return collected

    abs_folder = os.path.abspath(str(folder))
    if not os.path.exists(abs_folder):
        raise FileNotFoundError(f"Input folder not found: '{abs_folder}'")
    if not os.path.isdir(abs_folder):
        raise ValueError(f"Input folder path is not a directory: '{abs_folder}'")

    output_key = _path_key(output_dir) if output_dir else None
    if _path_key(abs_folder) == output_key:
        raise ValueError("--output-dir must differ from --folder to avoid reprocessing outputs")
    if recursive:
        for root, dirs, filenames in os.walk(abs_folder):
            dirs[:] = sorted(d for d in dirs if _path_key(os.path.join(root, d)) != output_key)
            for name in sorted(filenames):
                if name.lower().endswith(MEDIA_EXTENSIONS):
                    abs_p = os.path.abspath(os.path.join(root, name))
                    norm = os.path.normcase(abs_p)
                    if norm not in seen:
                        seen.add(norm)
                        collected.append(abs_p)
    else:
        for name in sorted(os.listdir(abs_folder)):
            abs_p = os.path.abspath(os.path.join(abs_folder, name))
            if os.path.isfile(abs_p) and name.lower().endswith(MEDIA_EXTENSIONS):
                norm = os.path.normcase(abs_p)
                if norm not in seen:
                    seen.add(norm)
                    collected.append(abs_p)

    return collected


def sanitize_filename_stem(file_path: str) -> str:
    raw_name = os.path.basename(file_path)
    if "_" in raw_name and len(raw_name.split("_")[0]) == 36:
        clean_name = "_".join(raw_name.split("_")[1:])
    else:
        clean_name = raw_name
    return os.path.splitext(clean_name)[0]


def allocate_unique_stem_prefix(output_dir: str, base_prefix: str, stem_names: list[str] | tuple[str, ...], ext: str = ".wav") -> str:
    """Return a collision-safe filename prefix in output_dir for stem outputs."""
    if ext and not ext.startswith("."):
        ext = f".{ext}"

    def has_conflict(prefix: str) -> bool:
        for stem in stem_names:
            candidate = os.path.join(output_dir, f"{prefix}_{stem}{ext}")
            if os.path.exists(candidate):
                return True
        return False

    if not os.path.exists(output_dir) or not has_conflict(base_prefix):
        return base_prefix

    idx = 0
    while True:
        candidate_prefix = f"{base_prefix}_{idx}"
        if not has_conflict(candidate_prefix):
            return candidate_prefix
        idx += 1


def allocate_unique_file(output_dir: str, stem_name: str, ext: str) -> str:
    if ext and not ext.startswith("."):
        ext = f".{ext}"
    candidate = os.path.join(output_dir, f"{stem_name}{ext}")
    if not os.path.exists(candidate):
        return candidate
    idx = 0
    while True:
        candidate = os.path.join(output_dir, f"{stem_name}_{idx}{ext}")
        if not os.path.exists(candidate):
            return candidate
        idx += 1


def compute_settings_identity(command: str, source_path: str, settings: dict) -> str:
    """
    Compute a deterministic hash representing source file identity + effective separation settings.
    Ensures --resume never skips unrelated model/variant/settings outputs.
    """
    abs_src = os.path.abspath(source_path)
    stat = os.stat(abs_src)
    payload = {
        "command": command,
        "source": os.path.normcase(abs_src),
        "source_size": stat.st_size,
        "source_mtime_ns": stat.st_mtime_ns,
        "settings": settings,
    }
    encoded = json.dumps(payload, sort_keys=True, ensure_ascii=True, separators=(",", ":")).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()


def _ledger_path(output_dir: str) -> str:
    return os.path.join(output_dir, RESUME_LEDGER_FILENAME)


def load_resume_ledger(output_dir: str) -> dict:
    path = _ledger_path(output_dir)
    if not os.path.isfile(path):
        return {"version": 1, "entries": {}}
    try:
        with open(path, "r", encoding="utf-8") as f:
            data = json.load(f)
        if isinstance(data, dict) and isinstance(data.get("entries"), dict):
            return data
    except (OSError, ValueError):
        pass
    return {"version": 1, "entries": {}}


def save_resume_entry(output_dir: str, identity: str, entry: dict) -> None:
    os.makedirs(output_dir, exist_ok=True)
    ledger = load_resume_ledger(output_dir)
    ledger["entries"][identity] = entry
    path = _ledger_path(output_dir)
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(ledger, f, indent=2)
    os.replace(tmp, path)


def find_resumable_entry(output_dir: str, identity: str) -> dict | None:
    ledger = load_resume_ledger(output_dir)
    entry = ledger.get("entries", {}).get(identity)
    if not isinstance(entry, dict):
        return None
    outputs = entry.get("outputs") or []
    if not outputs:
        return None
    for out_path in outputs:
        if not out_path or not os.path.isfile(out_path) or os.path.getsize(out_path) == 0:
            return None
    return entry


@contextmanager
def stdout_to_stderr_if_json(use_json: bool):
    """
    When --json is active, redirect sys.stdout to sys.stderr during execution
    so backend print() logs never corrupt JSON output on stdout.
    Yields the real stdout stream for writing the final JSON payload.
    """
    real_stdout = sys.stdout
    if not use_json:
        yield real_stdout
        return
    sys.stdout = sys.stderr
    try:
        yield real_stdout
    finally:
        sys.stdout = real_stdout


def write_json_output(stream, payload: dict, *, manifest_path: str | None = None) -> None:
    text = json.dumps(payload, indent=2, ensure_ascii=False)
    if manifest_path:
        abs_m = os.path.abspath(manifest_path)
        parent = os.path.dirname(abs_m)
        os.makedirs(parent, exist_ok=True)
        tmp = tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=parent, delete=False)
        try:
            with tmp:
                tmp.write(text + "\n")
            os.replace(tmp.name, abs_m)
        finally:
            if os.path.exists(tmp.name):
                os.unlink(tmp.name)
    if stream is not None:
        stream.write(text + "\n")
        stream.flush()
