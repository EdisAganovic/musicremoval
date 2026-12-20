"""Standalone Windows separation CLI entry point (no web server or downloader)."""
import os
import sys
from contextlib import redirect_stdout


def _bootstrap_paths() -> None:
    root_dir = os.path.dirname(os.path.abspath(__file__))
    backend_dir = os.path.join(root_dir, "backend")
    modules_dir = os.path.join(backend_dir, "modules")
    for path in (modules_dir, backend_dir):
        if path not in sys.path:
            sys.path.insert(0, path)


def _configure_utf8_streams() -> None:
    for stream in (sys.stdout, sys.stderr):
        if stream is not None and hasattr(stream, "reconfigure"):
            try:
                stream.reconfigure(encoding="utf-8", errors="replace")
            except Exception:
                pass


def main(argv=None) -> int:
    """Run the standalone separation CLI and ensure tracked child processes are cleaned up."""
    _configure_utf8_streams()
    _bootstrap_paths()

    from cli.parser import run_cli

    try:
        return run_cli(argv)
    except KeyboardInterrupt:
        return 130
    finally:
        pm = sys.modules.get("services.process_manager")
        if pm is not None:
            try:
                with redirect_stdout(sys.stderr):
                    pm.cleanup_all_children(reason="CLI exit")
            except Exception:
                pass


if __name__ == "__main__":
    raise SystemExit(main())
