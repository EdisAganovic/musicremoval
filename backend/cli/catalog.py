"""Pure-Python model catalog, alias resolution, and parameter validation (zero heavy imports)."""

DEFAULT_MODEL = "tiger"
DEFAULT_ROFORMER_MODEL = "mel_band_roformer_crowd_aufr33_viperx_sdr_8.7144.ckpt"
DEFAULT_TIGER_TARGET = "dialogue_sfx"
DEFAULT_TIGER_OVERLAP = 50
DEFAULT_TIGER_BATCH_SIZE = 8
DEFAULT_ROFORMER_BATCH_SIZE = 4
DEFAULT_DEMUCS_JOBS = 2
DEFAULT_DEMUCS_MODEL = "htdemucs"
DEFAULT_RESOLUTION = "1080p"

MODEL_ALIASES = {
    "tiger": "tiger",
    "tiger_dnr": "tiger",
    "tiger-dnr": "tiger",
    "roformer": "roformer",
    "bgm": "roformer",
    "mel_band_roformer": "roformer",
    "demucs": "demucs",
}

TIGER_CHECKPOINT = "JusperLee/TIGER-DnR"
TIGER_TARGETS = ("dialogue_sfx", "dialogue", "sfx", "music")
TIGER_OVERLAPS = (50, 75)
TIGER_STEMS = ("dialogue", "sfx", "music")

ROFORMER_MODELS = (
    {
        "key": "crowd",
        "id": "mel_band_roformer_crowd_aufr33_viperx_sdr_8.7144.ckpt",
        "name": "Mel-Band Roformer Crowd & BGM",
        "desc": "Best for Cartoons, Anime & Movies (Preserves Speech, Shouts & Foley)",
        "badge": "Recommended",
    },
    {
        "key": "kim",
        "id": "mel_band_roformer_kim_ft_unwa.ckpt",
        "name": "Mel-Band Roformer Vocals (Kim)",
        "desc": "Standard Song Vocal Extraction (Cleanest isolated vocals in modern music)",
        "badge": "Kim FT",
    },
    {
        "key": "viperx",
        "id": "model_mel_band_roformer_ep_3005_sdr_11.4360.ckpt",
        "name": "Mel-Band Roformer Vocals (ViperX)",
        "desc": "High-Fidelity Music Vocal Isolation (Minimal artifacts, rich high-end)",
        "badge": "SDR 11.43",
    },
    {
        "key": "bs",
        "id": "model_bs_roformer_ep_317_sdr_12.9755.ckpt",
        "name": "BS-Roformer Vocals (ViperX)",
        "desc": "BS-Roformer (Top-tier SDR benchmark score for clean vocals)",
        "badge": "SDR 12.97",
    },
    {
        "key": "duality",
        "id": "melband_roformer_instvoc_duality_v1.ckpt",
        "name": "Mel-Band Roformer InstVoc Duality (Kim)",
        "desc": "Specialized Film Model (High SDR for Music vs SFX+Dialogue)",
        "badge": "Film SFX HQ",
    },
    {
        "key": "mdx",
        "id": "MDX23C-8KFFT-InstVoc_HQ.ckpt",
        "name": "MDX23C InstVoc HQ",
        "desc": "Gentle Cartoon Mode (Preserves Musical/Synth Sound Effects)",
        "badge": "Cartoon SFX",
    },
    {
        "key": "karaoke",
        "id": "mel_band_roformer_karaoke_aufr33_viperx_sdr_10.1956.ckpt",
        "name": "Mel-Band Roformer Karaoke",
        "desc": "Heavy Score Stripper (Action Movies & Loud Soundtracks)",
        "badge": "High SDR",
    },
    {
        "key": "dereverb",
        "id": "dereverb_mel_band_roformer_anvuew_sdr_19.1729.ckpt",
        "name": "Mel-Band Roformer De-Reverb",
        "desc": "Studio Clean Dialogue (Strips Room Reverb & Hall Echo)",
        "badge": "De-Echo",
    },
    {
        "key": "denoise",
        "id": "denoise_mel_band_roformer_aufr33_sdr_27.9959.ckpt",
        "name": "Mel-Band Roformer Denoise & Clean",
        "desc": "Removes Background Noise & Hiss while keeping Dialogue intact",
        "badge": "Denoise",
    },
    {
        "key": "bleed",
        "id": "mel_band_roformer_bleed_suppressor_v1.ckpt",
        "name": "Mel-Band Roformer Bleed Suppressor",
        "desc": "Cleans High-Frequency Bleed from Vintage / Noisy Audio",
        "badge": "Clean Bleed",
    },
)

_ROFORMER_BY_KEY = {m["key"]: m["id"] for m in ROFORMER_MODELS}
_ROFORMER_BY_ID = {m["id"]: m["id"] for m in ROFORMER_MODELS}

DEMUCS_MODELS = {
    "htdemucs": {
        "stems": ("drums", "bass", "other", "vocals"),
        "description": "Hybrid Transformer Demucs v4 (4 stems)",
    },
    "htdemucs_ft": {
        "stems": ("drums", "bass", "other", "vocals"),
        "description": "Fine-tuned Hybrid Transformer Demucs v4 (4 stems, slower/higher quality)",
    },
    "htdemucs_6s": {
        "stems": ("drums", "bass", "other", "vocals", "guitar", "piano"),
        "description": "6-source Hybrid Transformer Demucs v4 (drums, bass, other, vocals, guitar, piano)",
    },
}

VALID_RESOLUTIONS = ("480p", "720p", "1080p", "4k", "2160p", "original", "source")

VALID_BENCHMARK_MODELS = ("tiger",) + tuple(m["id"] for m in ROFORMER_MODELS)


def resolve_model_family(value: str) -> str:
    if not value or not isinstance(value, str):
        raise ValueError("Model must be a non-empty string")
    norm = value.strip().lower()
    if norm not in MODEL_ALIASES:
        valid = ("tiger", "roformer", "demucs")
        raise ValueError(f"Unsupported model '{value}'. Choose from: {', '.join(valid)}")
    return MODEL_ALIASES[norm]


def resolve_roformer_model(value: str | None) -> str:
    if value is None:
        return DEFAULT_ROFORMER_MODEL
    if not isinstance(value, str) or not value.strip():
        raise ValueError("Roformer model cannot be empty")
    raw = value.strip()
    key_lower = raw.lower()
    if key_lower in _ROFORMER_BY_KEY:
        return _ROFORMER_BY_KEY[key_lower]
    if raw in _ROFORMER_BY_ID:
        return _ROFORMER_BY_ID[raw]
    for ckpt in _ROFORMER_BY_ID:
        if ckpt.lower() == key_lower:
            return ckpt
    valid_keys = ", ".join(_ROFORMER_BY_KEY.keys())
    raise ValueError(f"Unknown Roformer model '{value}'. Valid aliases: {valid_keys} (or exact .ckpt filename)")


def resolve_demucs_model(value: str | None) -> str:
    if value is None:
        return DEFAULT_DEMUCS_MODEL
    if not isinstance(value, str) or not value.strip():
        raise ValueError("Demucs model cannot be empty")
    norm = value.strip().lower()
    if norm not in DEMUCS_MODELS:
        raise ValueError(f"Unsupported Demucs model '{value}'. Valid variants: {', '.join(DEMUCS_MODELS.keys())}")
    return norm


def resolve_tiger_target(value: str | None) -> str:
    if value is None:
        return DEFAULT_TIGER_TARGET
    if not isinstance(value, str) or not value.strip():
        raise ValueError("TIGER target cannot be empty")
    norm = value.strip().lower()
    if norm not in TIGER_TARGETS:
        raise ValueError(f"Unsupported TIGER target '{value}'. Choose from: {', '.join(TIGER_TARGETS)}")
    return norm


def resolve_tiger_overlap(value) -> int:
    if value is None:
        return DEFAULT_TIGER_OVERLAP
    if isinstance(value, bool):
        raise ValueError("TIGER overlap must be 50 or 75")
    try:
        overlap = int(value)
    except (TypeError, ValueError) as exc:
        raise ValueError(f"TIGER overlap must be 50 or 75 (got '{value}')") from exc
    if overlap not in TIGER_OVERLAPS:
        raise ValueError(f"Unsupported TIGER overlap '{overlap}'. Choose 50 or 75")
    return overlap


def resolve_resolution(value: str | None) -> str:
    if value is None:
        return DEFAULT_RESOLUTION
    if not isinstance(value, str) or not value.strip():
        raise ValueError("Resolution cannot be empty")
    norm = value.strip().lower()
    if norm not in VALID_RESOLUTIONS:
        raise ValueError(f"Unsupported resolution '{value}'. Choose from: {', '.join(VALID_RESOLUTIONS)}")
    return norm


def resolve_benchmark_model(value: str | None) -> str:
    if value is None:
        return "tiger"
    if not isinstance(value, str) or not value.strip():
        raise ValueError("Benchmark model cannot be empty")
    if value.strip().lower() in ("tiger", "tiger_dnr", "tiger-dnr"):
        return "tiger"
    return resolve_roformer_model(value)


def get_expected_stems(model: str, *, demucs_model: str = DEFAULT_DEMUCS_MODEL) -> tuple[str, ...]:
    canonical = resolve_model_family(model)
    if canonical == "tiger":
        return TIGER_STEMS
    if canonical == "roformer":
        return ("vocals", "instrumental")
    if canonical == "demucs":
        return DEMUCS_MODELS[resolve_demucs_model(demucs_model)]["stems"]
    raise ValueError(f"Unsupported stem model: {model}")


def get_models_catalog() -> dict:
    return {
        "default_model": DEFAULT_MODEL,
        "families": {
            "tiger": {
                "aliases": ["tiger", "tiger_dnr", "tiger-dnr"],
                "hardware": "GPU (CPU fallback)",
                "checkpoint": TIGER_CHECKPOINT,
                "targets": list(TIGER_TARGETS),
                "default_target": DEFAULT_TIGER_TARGET,
                "overlaps": list(TIGER_OVERLAPS),
                "default_overlap": DEFAULT_TIGER_OVERLAP,
                "default_batch_size": DEFAULT_TIGER_BATCH_SIZE,
                "stems": list(TIGER_STEMS),
                "supports_stems_command": True,
            },
            "roformer": {
                "aliases": ["roformer", "bgm", "mel_band_roformer"],
                "hardware": "GPU (CPU fallback)",
                "description": "Audio-centric separation and cleanup tools (also extracts audio when given video input).",
                "default_model": DEFAULT_ROFORMER_MODEL,
                "default_batch_size": DEFAULT_ROFORMER_BATCH_SIZE,
                "models": [dict(m) for m in ROFORMER_MODELS],
                "stems": ["vocals", "instrumental"],
                "supports_stems_command": True,
            },
            "demucs": {
                "aliases": ["demucs"],
                "hardware": "GPU (CPU fallback)",
                "default_model": DEFAULT_DEMUCS_MODEL,
                "default_jobs": DEFAULT_DEMUCS_JOBS,
                "variants": {
                    name: {"stems": list(info["stems"]), "description": info["description"]}
                    for name, info in DEMUCS_MODELS.items()
                },
                "supports_stems_command": True,
            },
        },
        "resolutions": list(VALID_RESOLUTIONS),
    }
