/**
 * Detects why a <video> element cannot show a picture.
 * Returns a short, user-facing reason, or null when playback looks fine.
 *
 * Browsers play MKV only when the codecs inside are ones they support
 * (H.264/VP9/AV1 video, AAC/Opus/MP3 audio). HEVC, MPEG-4 Part 2, ProRes,
 * AC-3/DTS audio and so on fail, and Firefox/Safari cannot open MKV at all.
 */
import { translate } from "../i18n";

export function describeVideoFailure(video, fileName = "") {
  if (!video) return null;
  const ext = (fileName.split(".").pop() || "").toLowerCase();
  const container = ext ? `.${ext.toUpperCase()}` : "This";
  const err = video.error;
  if (err) {
    if (err.code === 4) {
      return translate("videoNotice.unsupportedFormat", { container });
    }
    if (err.code === 3) {
      return translate("videoNotice.decodeError");
    }
    return translate("videoNotice.loadError");
  }
  // Metadata loaded but there is no picture: the audio track decodes, the video track does not.
  if (video.readyState >= 1 && video.videoWidth === 0) {
    return translate("videoNotice.noVideoTrack");
  }
  return null;
}
