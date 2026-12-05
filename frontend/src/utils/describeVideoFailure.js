/**
 * Detects why a <video> element cannot show a picture.
 * Returns a short, user-facing reason, or null when playback looks fine.
 *
 * Browsers play MKV only when the codecs inside are ones they support
 * (H.264/VP9/AV1 video, AAC/Opus/MP3 audio). HEVC, MPEG-4 Part 2, ProRes,
 * AC-3/DTS audio and so on fail, and Firefox/Safari cannot open MKV at all.
 */
export function describeVideoFailure(video, fileName = "") {
  if (!video) return null;
  const ext = (fileName.split(".").pop() || "").toLowerCase();
  const container = ext ? `.${ext.toUpperCase()}` : "This";
  const err = video.error;
  if (err) {
    if (err.code === 4) {
      return `${container} file uses a format this browser cannot play (the container or its codec, e.g. HEVC or MPEG-4 video).`;
    }
    if (err.code === 3) {
      return "The browser could not decode this video (unsupported or damaged codec).";
    }
    return "The video could not be loaded.";
  }
  // Metadata loaded but there is no picture: the audio track decodes, the video track does not.
  if (video.readyState >= 1 && video.videoWidth === 0) {
    return "The browser can read this file but cannot decode its video track (codec such as HEVC is not supported here).";
  }
  return null;
}
