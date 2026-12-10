import React from "react";

export const TIGER_TARGETS = [
  { id: "dialogue_sfx", nameKey: "sep.tiger.dialogue_sfx.name", descKey: "sep.tiger.dialogue_sfx.desc", name: "🎬 Dialogue + sound effects (no music)", desc: "Keeps speech and all sound effects (SFX), removes only the music" },
  { id: "dialogue", nameKey: "sep.tiger.dialogue.name", descKey: "sep.tiger.dialogue.desc", name: "🗣️ Dialogue Only", desc: "Pure speech isolation (ideal for voiceovers / dubbing)" },
  { id: "sfx", nameKey: "sep.tiger.sfx.name", descKey: "sep.tiger.sfx.desc", name: "💥 Sound effects only (SFX)", desc: "Only the sound effects: impacts, footsteps, ambience (no speech, no music)" },
  { id: "music", nameKey: "sep.tiger.music.name", descKey: "sep.tiger.music.desc", name: "🎼 Music Only", desc: "Isolates only the background musical score" }
];

export const ROFORMER_MODELS = [
  {
    id: "mel_band_roformer_crowd_aufr33_viperx_sdr_8.7144.ckpt",
    key: "crowd",
    name: "🎬 Mel-Band Roformer Crowd & BGM",
    desc: "Best for Cartoons, Anime & Movies (Preserves Speech, Shouts & Foley)",
    badge: "Recommended"
  },
  {
    id: "mel_band_roformer_kim_ft_unwa.ckpt",
    key: "kim",
    name: "🎤 Mel-Band Roformer Vocals (Kim)",
    desc: "Standard Song Vocal Extraction (Cleanest isolated vocals in modern music)",
    badge: "Kim FT"
  },
  {
    id: "model_mel_band_roformer_ep_3005_sdr_11.4360.ckpt",
    key: "viperx",
    name: "💎 Mel-Band Roformer Vocals (ViperX)",
    desc: "High-Fidelity Music Vocal Isolation (Minimal artifacts, rich high-end)",
    badge: "SDR 11.43"
  },
  {
    id: "model_bs_roformer_ep_317_sdr_12.9755.ckpt",
    key: "bs",
    name: "⚡ BS-Roformer Vocals (ViperX)",
    desc: "Bit-Stream Roformer (Top-tier SDR benchmark score for clean vocals)",
    badge: "SDR 12.97"
  },
  {
    id: "melband_roformer_instvoc_duality_v1.ckpt",
    key: "duality",
    name: "🎥 Mel-Band Roformer InstVoc Duality (Kim)",
    desc: "Specialized Film Model (High SDR for Music vs SFX+Dialogue)",
    badge: "Film SFX HQ"
  },
  {
    id: "MDX23C-8KFFT-InstVoc_HQ.ckpt",
    key: "mdx",
    name: "🎨 MDX23C InstVoc HQ",
    desc: "Gentle Cartoon Mode (Preserves Musical/Synth Sound Effects)",
    badge: "Cartoon SFX"
  },
  {
    id: "mel_band_roformer_karaoke_aufr33_viperx_sdr_10.1956.ckpt",
    key: "karaoke",
    name: "🎼 Mel-Band Roformer Karaoke",
    desc: "Heavy Score Stripper (Action Movies & Loud Soundtracks)",
    badge: "High SDR"
  },
  {
    id: "dereverb_mel_band_roformer_anvuew_sdr_19.1729.ckpt",
    key: "dereverb",
    name: "🏛️ Mel-Band Roformer De-Reverb",
    desc: "Studio Clean Dialogue (Strips Room Reverb & Hall Echo)",
    badge: "De-Echo"
  },
  {
    id: "denoise_mel_band_roformer_aufr33_sdr_27.9959.ckpt",
    key: "denoise",
    name: "✨ Mel-Band Roformer Denoise & Clean",
    desc: "Removes Background Noise & Hiss while keeping Dialogue intact",
    badge: "Denoise"
  },
  {
    id: "mel_band_roformer_bleed_suppressor_v1.ckpt",
    key: "bleed",
    name: "🧹 Mel-Band Roformer Bleed Suppressor",
    desc: "Cleans High-Frequency Bleed from Vintage / Noisy Audio",
    badge: "Clean Bleed"
  }
];

// Short plain-language help for each separation model (shown under the model buttons).
export const MODEL_INFO = {
  both: {
    title: "Spleeter + Demucs",
    hardware: "CPU + GPU",
    summary:
      "Runs both models and blends their vocals for a very clean result. Spleeter works on the CPU and Demucs on the GPU, so they run side by side.",
    note: "Even combined, some sound effects can still be lost.",
  },
  roformer: {
    title: "Roformer BGM",
    hardware: "GPU",
    summary:
      "Usually used for music. It separates vocals from background music using specialised checkpoints. Choose a checkpoint below for songs, movies or cartoons.",
  },
  tiger: {
    title: "TIGER-DnR",
    hardware: "GPU",
    summary:
      "The most advanced option. It splits a mix into dialogue, sound effects and music, so you can keep speech and effects and drop the score.",
    note: "Two quality modes: 50% Fast, or 75% Ultra HQ (slower, smoother).",
  },
  demucs: {
    title: "Demucs",
    hardware: "GPU",
    summary:
      "Deep-learning separation that runs on the GPU. Very good quality, especially for vocals. With more than one GPU the work is split in parallel.",
    note: "Some sound effects can be lost.",
  },
  spleeter: {
    title: "Spleeter",
    hardware: "CPU",
    summary:
      "A lightweight vocals / accompaniment split that runs on the CPU, so it works without a GPU. Very good quality for speech and singing.",
    note: "Some sound effects can be lost.",
  },
};
