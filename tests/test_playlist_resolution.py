"""Playlists cap the video resolution instead of picking one stream ID."""
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / "backend")]
from services.download_helpers import parse_max_height


def test_known_heights_are_accepted():
    assert parse_max_height({"max_height": 1080}) == 1080
    assert parse_max_height({"max_height": "720"}) == 720


def test_missing_or_odd_values_mean_best():
    assert parse_max_height({}) is None
    assert parse_max_height(None) is None
    assert parse_max_height({"max_height": 999}) is None
    assert parse_max_height({"max_height": "abc"}) is None


def test_separation_model_defaults_to_both():
    from services.download_helpers import parse_separation_model
    assert parse_separation_model({"separation_model": "roformer"}) == "roformer"
    assert parse_separation_model({"separation_model": "nope"}) == "both"
    assert parse_separation_model(None) == "both"


def test_terminal_colour_codes_are_removed():
    from services.download_helpers import strip_ansi
    assert strip_ansi("\x1b[0;31mERROR:\x1b[0m bad") == "ERROR: bad"


def test_track_number_prefixes_the_file_name():
    import os
    from services.download_helpers import build_outtmpl
    assert os.path.basename(build_outtmpl("d", None, None, 3)) == "03 - %(title)s.%(ext)s"
    assert os.path.basename(build_outtmpl("d", None, None, None)) == "%(title)s.%(ext)s"
    assert os.path.basename(build_outtmpl("d", None, None, "x")) == "%(title)s.%(ext)s"


def test_separation_settings_from_a_preset():
    from services.download_helpers import separation_kwargs
    kw = separation_kwargs({"separation_model": "tiger", "separation": {"tiger_target": "dialogue_sfx", "tiger_overlap": "4", "remove_silence": True}})
    assert kw["model"] == "tiger" and kw["tiger_target"] == "dialogue_sfx" and kw["tiger_overlap"] == 4
    assert kw["remove_silence"] is True and kw["skip_docker_image"] is True
    assert separation_kwargs(None)["model"] == "both"


def test_version_numbers_with_and_without_leading_zero_match():
    from services.download_helpers import same_version
    assert same_version("2026.3.17", "2026.03.17")
    assert not same_version("2026.3.17", "2026.12.12")


def test_cookie_status(tmp_path):
    from services.download_helpers import cookie_status
    assert cookie_status(str(tmp_path / "none.txt"))["state"] == "missing"
    f = tmp_path / "c.txt"
    f.write_text("# Netscape HTTP Cookie File\n.youtube.com\tTRUE\t/\tTRUE\t1000\tSID\tx\n")
    assert cookie_status(str(f), now=2000)["state"] == "expired"
    f.write_text(".youtube.com\tTRUE\t/\tTRUE\t5000000\tSID\tx\n#HttpOnly_.youtube.com\tTRUE\t/\tTRUE\t5000000000\tLOGIN_INFO\ty\n")
    assert cookie_status(str(f), now=2000)["state"] == "ok"
    f.write_text(".youtube.com\tTRUE\t/\tTRUE\t5000000\tPREF\tx\n")
    assert cookie_status(str(f), now=2000)["state"] == "no_login"
