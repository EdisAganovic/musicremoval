"""Pan and limiting in the Studio mixdown must match what the editor plays."""
from pathlib import Path
import sys

import numpy as np
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))

from services.audio_project_service import pan_stereo, peak_limiter

LIMIT = 10 ** (-.5 / 20)


# Left/right levels measured from a browser StereoPannerNode fed identical channels.
@pytest.mark.parametrize("pan,left,right", [(0, 1, 1), (.1, .988, 1.156), (.5, .707, 1.707), (1, 0, 2), (-.5, 1.707, .707), (-1, 2, 0)])
def test_pan_matches_browser(pan, left, right):
    out = pan_stereo(np.ones((4, 2), dtype=np.float32), pan)
    np.testing.assert_allclose(out[0], [left, right], atol=.001)
    assert out.dtype == np.float32


def test_limiter_only_turns_down_audio_near_a_peak():
    audio = np.full((44100 * 2, 2), .3, dtype=np.float32)
    audio[44100, 0] = 3.0
    out = peak_limiter(audio)
    assert np.max(np.abs(out)) <= LIMIT + 1e-6
    assert out[44100, 0] == pytest.approx(LIMIT, abs=1e-3)
    np.testing.assert_allclose(out[:44100 - 4410], .3, atol=1e-6)
    np.testing.assert_allclose(out[44100 + 4410:], .3, atol=1e-6)
    np.testing.assert_allclose(out[44100 - 500], out[44100 - 500, 0])  # both channels move together


def test_limiter_handles_noise_and_leaves_quiet_or_short_audio_alone():
    noise = np.random.default_rng(1).normal(0, .8, (44100, 2)).astype(np.float32)
    assert np.max(np.abs(peak_limiter(noise))) <= LIMIT + 1e-6
    quiet = noise * .05
    assert peak_limiter(quiet) is quiet
    assert peak_limiter(np.zeros((0, 2), dtype=np.float32)).shape == (0, 2)
    assert np.max(np.abs(peak_limiter(np.full((3, 2), 2, dtype=np.float32)))) <= LIMIT + 1e-6
