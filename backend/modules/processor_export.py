"""
MODULE: processor_export.py - VIDEO AND AUDIO EXPORT FINALIZATION

ROLE: Handles FFmpeg-based video remuxing, fallback encoders, super keyframe multi-chunk export,
      and instrumental/karaoke file rendering.
"""
import os
import shutil
import subprocess
import tempfile

from colorama import Fore, Style

try:
    from services.process_manager import tracked_run
except ImportError:
    tracked_run = subprocess.run

from module_ffmpeg import (
    FFMPEG_EXE,
    convert_audio_with_ffmpeg,
    execute_super_keyframe_nvenc_export,
    get_resolution_scale_filter,
    get_video_codec,
    get_nvenc_device_ids,
    resolve_h264_video_codec,
)

TEMP_DIR = "_temp"


def execute_ffmpeg_video_export(
    input_file, audio_file, output_file, output_format,
    video_codec, video_bitrate, audio_codec, audio_bitrate,
    skip_video_encoding=False, super_keyframe=False, resolution="1080p",
    description="video", update_progress_cb=None
):
    """
    Export MP4 with H.264 video and AAC audio. Copying is allowed only for
    existing H.264 video; encoder failures fall back to CPU H.264 encoding.
    """
    if os.path.splitext(output_file)[1].lower() != ".mp4":
        raise ValueError("Video exports require an .mp4 output filename")
    output_format = "mp4"
    audio_codec = "aac"
    wants_copy = skip_video_encoding or video_codec == "copy"
    copy_h264 = wants_copy and (get_video_codec(input_file) or "").lower() == "h264"
    requested_codec = video_codec if video_codec in ("h264_nvenc", "h264", "libx264", "x264") else "h264_nvenc"
    codec_to_try = "copy" if copy_h264 else resolve_h264_video_codec(requested_codec)
    selected_gpu_ids = get_nvenc_device_ids() if codec_to_try == "h264_nvenc" else []
    if codec_to_try == "h264_nvenc" and not selected_gpu_ids:
        codec_to_try = "libx264"
    if wants_copy and not copy_h264:
        print("Source video is not H.264; converting to H.264/AAC MP4.")

    if super_keyframe and not copy_h264:
        resolved = codec_to_try
        if resolved == "h264_nvenc":
            try:
                print(f"\n{Fore.CYAN}[Super Keyframe] Attempting parallel multi-chunk NVENC video export...{Style.RESET_ALL}")
                if execute_super_keyframe_nvenc_export(
                    input_file=input_file,
                    audio_file=audio_file,
                    output_file=output_file,
                    output_format=output_format,
                    video_bitrate=video_bitrate,
                    audio_codec=audio_codec,
                    audio_bitrate=audio_bitrate,
                    resolution=resolution,
                    update_progress_cb=update_progress_cb
                ):
                    return True
            except Exception as e:
                print(f"{Fore.YELLOW}Super Keyframe export failed: {e}. Falling back to standard pipeline.{Style.RESET_ALL}")

    tmp_target = output_file + ".tmp"

    def build_cmd(vcodec):
        cmd = [FFMPEG_EXE, "-loglevel", "error", "-y"]
        if vcodec == "h264_nvenc":
            cmd.extend(["-hwaccel", "cuda", "-hwaccel_device", selected_gpu_ids[0]])
        cmd.extend([
            "-i", input_file,
            "-i", audio_file,
        ])
        if vcodec == "copy":
            cmd.extend(["-c:v", "copy"])
        else:
            scale_filter = get_resolution_scale_filter(resolution)
            cmd.extend(["-vf", scale_filter, "-c:v", vcodec])
            if vcodec == "h264_nvenc":
                cmd.extend(["-gpu", selected_gpu_ids[0], "-preset", "p4", "-tune", "hq"])
            if video_bitrate:
                cmd.extend(["-b:v", video_bitrate])

        cmd.extend(["-c:a", audio_codec])
        if audio_bitrate:
            cmd.extend(["-b:a", audio_bitrate])

        cmd.extend(["-map", "0:v:0", "-map", "1:a:0", "-shortest"])
        cmd.extend(["-movflags", "+faststart", "-f", "mp4"])
        cmd.append(tmp_target)
        return cmd

    attempts = [codec_to_try]
    if codec_to_try == "h264_nvenc":
        attempts.append("libx264")
    if codec_to_try == "copy":
        attempts.append("libx264")

    last_error = None
    for attempt_codec in attempts:
        cmd = build_cmd(attempt_codec)
        print(f"\n{Fore.MAGENTA}Executing ({description} with {attempt_codec}): {' '.join(cmd)}{Style.RESET_ALL}")
        if update_progress_cb:
            update_progress_cb("Finalizing output", 95)
        try:
            tracked_run(cmd, check=True)
            if os.path.exists(tmp_target) and os.path.getsize(tmp_target) > 0:
                if os.path.exists(output_file):
                    try:
                        os.remove(output_file)
                    except OSError:
                        pass
                shutil.move(tmp_target, output_file)
                print(f"{Fore.GREEN}[OK] Successfully created {description} output: {output_file} (using {attempt_codec}){Style.RESET_ALL}")
                return True
        except subprocess.CalledProcessError as e:
            last_error = e
            if os.path.exists(tmp_target):
                try:
                    os.remove(tmp_target)
                except OSError:
                    pass
            print(f"{Fore.YELLOW}Warning: Video export with '{attempt_codec}' failed. Attempting next fallback...{Style.RESET_ALL}")

    if os.path.exists(tmp_target):
        try:
            os.remove(tmp_target)
        except OSError:
            pass
    print(f"{Fore.RED}Error: All video export codec attempts failed for {output_file}: {last_error}{Style.RESET_ALL}")
    raise last_error or RuntimeError(f"Video export produced no output: {output_file}")


def encode_instrumental_output(
    instrumental_wav_path, is_audio_only, input_file, output_folder,
    base_filename, settings, skip_video_encoding, original_duration
):
    """
    Encode the instrumental/karaoke track into a final output file.
    Returns the output path on success, or None on failure (logged, not raised).
    """
    try:
        temp_instrumental_aac_file = tempfile.NamedTemporaryFile(suffix="_instrumental.aac", delete=False, dir=TEMP_DIR)
        instrumental_aac_path = temp_instrumental_aac_file.name
        temp_instrumental_aac_file.close()

        try:
            if not convert_audio_with_ffmpeg(instrumental_wav_path, instrumental_aac_path, normalize_audio=True):
                print(f"{Fore.YELLOW}Warning: Failed to finalize instrumental audio format, skipping instrumental output.{Style.RESET_ALL}")
                return None

            video_settings = settings.get('video', {})
            audio_settings = settings.get('audio', {})
            audio_codec = audio_settings.get('codec', 'aac')
            audio_bitrate = audio_settings.get('bitrate')

            if is_audio_only:
                audio_output_format = "mp3"
                if input_file.lower().endswith('.flac'):
                    audio_output_format = "flac"
                elif input_file.lower().endswith('.wav'):
                    audio_output_format = "wav"
                elif input_file.lower().endswith('.m4a'):
                    audio_output_format = "m4a"

                output_instrumental = os.path.join(output_folder, f"{base_filename}_instrumental.{audio_output_format}")
                final_ffmpeg_cmd = [FFMPEG_EXE, "-loglevel", "error", "-y", "-i", instrumental_aac_path]
                if audio_output_format == "flac":
                    final_ffmpeg_cmd.extend(["-c:a", "flac"])
                elif audio_output_format == "wav":
                    final_ffmpeg_cmd.extend(["-c:a", "pcm_s16le"])
                elif audio_output_format == "mp3":
                    final_ffmpeg_cmd.extend(["-c:a", "libmp3lame"])
                    if audio_bitrate:
                        final_ffmpeg_cmd.extend(["-b:a", audio_bitrate])
                elif audio_output_format == "m4a":
                    final_ffmpeg_cmd.extend(["-c:a", audio_codec if audio_codec != "libmp3lame" else "aac"])
                    if audio_bitrate:
                        final_ffmpeg_cmd.extend(["-b:a", audio_bitrate])
                else:
                    final_ffmpeg_cmd.extend(["-c:a", audio_codec])
                    if audio_bitrate:
                        final_ffmpeg_cmd.extend(["-b:a", audio_bitrate])
                final_ffmpeg_cmd.append(output_instrumental)

                print(f"{Fore.MAGENTA}Executing (instrumental): {' '.join(final_ffmpeg_cmd)}{Style.RESET_ALL}")
                tracked_run(final_ffmpeg_cmd, check=True)
                print(f"{Fore.GREEN}[OK] Successfully created instrumental output: {output_instrumental}{Style.RESET_ALL}")
                return output_instrumental
            else:
                video_codec = video_settings.get('codec', 'h264_nvenc')
                output_format = "mp4"
                output_instrumental = os.path.join(output_folder, f"{base_filename}_instrumental.{output_format}")

                execute_ffmpeg_video_export(
                    input_file=input_file,
                    audio_file=instrumental_aac_path,
                    output_file=output_instrumental,
                    output_format=output_format,
                    video_codec=video_codec,
                    video_bitrate=video_settings.get('bitrate'),
                    audio_codec=audio_codec,
                    audio_bitrate=audio_bitrate,
                    skip_video_encoding=skip_video_encoding,
                    description="instrumental"
                )
                return output_instrumental
        finally:
            if os.path.exists(instrumental_aac_path):
                try:
                    os.remove(instrumental_aac_path)
                except OSError:
                    pass
    except Exception as e:
        print(f"{Fore.YELLOW}Warning: Failed to create instrumental output: {e}{Style.RESET_ALL}")
        return None
