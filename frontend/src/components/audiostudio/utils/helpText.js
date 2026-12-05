// Plain-language explanations for advanced Audio Studio terms (shown by InfoHint).
export const HELP = {
  scanBleed: {
    title: "Scan bleed",
    body: [
      "Looks for leftover background music inside a track that should only contain speech or effects. No separation model is perfect, so faint music often leaks into the Dialogue and Sound Effects stems.",
      "It analyses the audio for steady musical tones between 150 Hz and 4 kHz and marks matching sections in amber, labelled \"Bleed\".",
      "It only marks sections; nothing is removed. Select a marked section, then use Silence or Delete.",
      "Best used on Dialogue and Sound Effects. Held vowels or singing can also be flagged.",
    ],
  },
  normalizePeak: {
    title: "Normalize peak",
    body: [
      "Raises or lowers the whole track so its single loudest moment reaches -0.5 dBFS, just under the digital maximum.",
      "This makes the track as loud as possible without clipping. It does not match how loud tracks sound to the ear; use -14 LUFS for that.",
      "Warning: this rewrites the track's audio file and cannot be undone.",
    ],
  },
  lufs: {
    title: "-14 LUFS",
    body: [
      "LUFS measures perceived loudness over the whole track. -14 LUFS is the level YouTube and Spotify aim for, so the track won't be turned down when published.",
      "Unlike Normalize peak, it matches how loud the track sounds, not just its highest peak. Peaks are kept under -1 dB.",
      "Warning: this rewrites the track's audio file and cannot be undone.",
    ],
  },
  remux: {
    title: "Remux video",
    body: [
      "Mixes all your tracks into one clean audio track, then puts it into the original video in place of the old audio.",
      "The video is copied as-is, not re-encoded, so there is no quality loss and it is fast. The audio is saved as AAC 256 kbps in an MP4 file.",
      "Muted tracks, solo, volume, pan and your cuts are all applied. The result is saved to the nomusic folder and the project folder.",
    ],
  },
  copyVideo: {
    title: "Copy H.264 video",
    body: [
      "When your video is already H.264 (the most common format), it is copied into the result as-is instead of being re-encoded. That is much faster and loses no picture quality.",
      "If the video uses another codec, it is converted to H.264 anyway so it plays everywhere.",
      "The result is always an MP4 file with AAC audio. Turn this off only if you want to change the resolution.",
    ],
  },
  removeSilence: {
    title: "Remove silence",
    body: [
      "Cuts out the quiet gaps from the result. Any pause longer than 2 seconds is shortened, and 1 second of quiet is kept before and after each spoken part so it does not sound chopped.",
      "The finished file will be shorter than the original. Useful for long recordings with lots of dead air.",
    ],
  },
  tigerTargets: {
    title: "What TIGER can extract",
    body: [
      "TIGER splits a mix into three parts: dialogue (speech), sound effects and music. Pick which of them you want to keep.",
      "SFX means sound effects: everything that is neither speech nor music, such as explosions, impacts, engines, crowds and ambient noise.",
      "Foley is a film term for everyday sounds recorded or recreated to match the picture, for example footsteps, rustling clothes, doors and objects being handled. It is part of the sound effects.",
      "Dialogue + sound effects removes only the music. Sound effects only keeps no speech and no music.",
    ],
  },
  exportMix: {
    title: "Export mix",
    body: [
      "Renders all tracks into a single final audio file (master WAV and AAC), applying mute, solo, volume, pan and cuts.",
      "Use Remux video instead if you want the audio put back into the original video.",
    ],
  },
};
