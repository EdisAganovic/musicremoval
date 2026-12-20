import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "backend"))

from services.studio_render import keep_segments, project_time_cuts, safe_stem, video_cut_args


def test_keep_segments_replays_cuts_in_order():
    cuts = [{"start": 10, "end": 20}, {"start": 30, "end": 35}]
    assert keep_segments(cuts, 60) == [(0.0, 10.0), (20.0, 40.0), (45.0, 60.0)]
    assert keep_segments([], 60) == [(0.0, 60.0)]
    assert keep_segments([{"start": 0, "end": 60}], 60) == []
    assert keep_segments([{"start": 50, "end": 80}], 60) == [(0.0, 50.0)]


def test_time_cuts_come_from_the_longest_track_list():
    cuts = [{"start": 1, "end": 2}]
    assert project_time_cuts([{"id": "new"}, {"time_cuts": cuts}]) == cuts


def test_video_cut_filter_and_names():
    args = video_cut_args([(0.0, 10.0), (20.0, 40.0)])
    graph = args[1]
    assert "trim=start=0.000000:end=10.000000" in graph
    assert "[v0][v1]concat=n=2:v=1:a=0[vout]" in graph
    assert args[-2:] == ["-map", "[vout]"]
    assert safe_stem(r"C:\x\My: clip?.mp4") == "My_ clip_"
