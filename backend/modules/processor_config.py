"""
MODULE: processor_config.py - PROCESSOR CONFIGURATION AND FILE TYPE UTILITIES

ROLE: Manages video/audio format configuration loading, file type detection,
      and check for existing processed outputs.
"""
import json
import os
import re
from copy import deepcopy

from colorama import Fore, Style

# Supported file extensions
VIDEO_EXTENSIONS = ('.mp4', '.mkv', '.mov', '.avi', '.flv', '.webm', '.wmv')
AUDIO_EXTENSIONS = ('.mp3', '.wav', '.flac', '.aac', '.ogg', '.m4a', '.wma')

# Default configuration
DEFAULT_CONFIG = {
    "video": {
        "codec": "h264_nvenc",
        "bitrate": None
    },
    "audio": {
        "codec": "aac",
        "bitrate": "192k"
    },
    "output": {
        "format": "mp4"
    },
    "processing": {
        "demucs_workers": 4,
        "skip_video_encoding": False
    }
}


def load_config(config_path='data/video.json'):
    """
    Loads and validates the video.json configuration file.
    Returns a validated config dict, falling back to defaults on any error.
    """
    config = deepcopy(DEFAULT_CONFIG)

    if not os.path.exists(config_path):
        print(f"{Fore.YELLOW}Config file '{config_path}' not found. Using default settings.{Style.RESET_ALL}")
        return config

    try:
        with open(config_path, 'r', encoding='utf-8') as f:
            user_config = json.load(f)

        if not isinstance(user_config, dict):
            raise ValueError("Config must be a JSON object")

        if 'video' in user_config:
            if not isinstance(user_config['video'], dict):
                raise ValueError("'video' must be an object")
            video_config = user_config['video']
            if 'codec' in video_config:
                if not isinstance(video_config['codec'], str):
                    raise ValueError("'video.codec' must be a string")
                config['video']['codec'] = video_config['codec']
            if 'bitrate' in video_config:
                if video_config['bitrate'] is not None and not isinstance(video_config['bitrate'], str):
                    raise ValueError("'video.bitrate' must be a string (e.g., '1800k') or null")
                config['video']['bitrate'] = video_config['bitrate']

        if 'audio' in user_config:
            if not isinstance(user_config['audio'], dict):
                raise ValueError("'audio' must be an object")
            audio_config = user_config['audio']
            if 'codec' in audio_config:
                if not isinstance(audio_config['codec'], str):
                    raise ValueError("'audio.codec' must be a string")
                config['audio']['codec'] = audio_config['codec']
            if 'bitrate' in audio_config:
                if audio_config['bitrate'] is not None and not isinstance(audio_config['bitrate'], str):
                    raise ValueError("'audio.bitrate' must be a string (e.g., '128k') or null")
                config['audio']['bitrate'] = audio_config['bitrate']

        if 'output' in user_config:
            if not isinstance(user_config['output'], dict):
                raise ValueError("'output' must be an object")
            output_config = user_config['output']
            if 'format' in output_config:
                if not isinstance(output_config['format'], str):
                    raise ValueError("'output.format' must be a string")
                config['output']['format'] = output_config['format']

        if 'processing' not in config:
            config['processing'] = {'demucs_workers': 4, 'skip_video_encoding': False}
        if 'processing' in user_config:
            if not isinstance(user_config['processing'], dict):
                raise ValueError("'processing' must be an object")
            proc_config = user_config['processing']
            if 'demucs_workers' in proc_config:
                if not isinstance(proc_config['demucs_workers'], int):
                    raise ValueError("'processing.demucs_workers' must be an integer")
                config['processing']['demucs_workers'] = proc_config['demucs_workers']
            if 'skip_video_encoding' in proc_config:
                config['processing']['skip_video_encoding'] = bool(proc_config['skip_video_encoding'])

        print(f"{Fore.GREEN}Configuration loaded successfully from '{config_path}'.{Style.RESET_ALL}")
        return config

    except json.JSONDecodeError as e:
        print(f"{Fore.RED}Error: Invalid JSON in '{config_path}': {e}{Style.RESET_ALL}")
        return deepcopy(DEFAULT_CONFIG)
    except ValueError as e:
        print(f"{Fore.RED}Error: Invalid configuration in '{config_path}': {e}{Style.RESET_ALL}")
        return deepcopy(DEFAULT_CONFIG)
    except Exception as e:
        print(f"{Fore.RED}Error: Could not load '{config_path}': {e}{Style.RESET_ALL}")
        return deepcopy(DEFAULT_CONFIG)


def is_audio_file(file_path):
    """Check if the file is an audio-only file."""
    return file_path.lower().endswith(AUDIO_EXTENSIONS)


def is_video_file(file_path):
    """Check if the file is a video file."""
    return file_path.lower().endswith(VIDEO_EXTENSIONS)


def is_file_processed(input_file, output_dir=None):
    """
    Check if the input file has already been processed and the output exists in output_dir (or NOMUSIC_DIR).
    Returns the path to the existing output file if found, otherwise None.
    """
    from core.constants import NOMUSIC_DIR
    output_folder = os.path.abspath(output_dir) if output_dir else NOMUSIC_DIR
    if not os.path.exists(output_folder):
        return None

    raw_name = os.path.basename(input_file)
    if "_" in raw_name and len(raw_name.split("_")[0]) == 36:
        clean_name_base = os.path.splitext("_".join(raw_name.split("_")[1:]))[0]
    else:
        clean_name_base = os.path.splitext(raw_name)[0]

    # Match the exact output naming (nomusic_<name>[_N][_vocals|_instrumental|_novocals].<ext>)
    # so "song" does not match the output of "my_song2".
    pattern = re.compile(
        rf"^nomusic_{re.escape(clean_name_base)}(_\d+)?(_vocals|_instrumental|_novocals)?\.[^.]+$",
        re.IGNORECASE,
    )
    for f in os.listdir(output_folder):
        if pattern.match(f):
            return os.path.join(output_folder, f)

    return None
