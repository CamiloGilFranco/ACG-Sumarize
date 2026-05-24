import argparse
import json
import mimetypes
import shutil
import subprocess
import uuid
from datetime import datetime, timezone
from pathlib import Path
from urllib import error, request

MAX_OPENAI_AUDIO_BYTES = 24 * 1024 * 1024
CHUNK_SECONDS = 600


def now_iso():
    return datetime.now(timezone.utc).isoformat()


def _read_json_response(http_response):
    payload = http_response.read().decode("utf-8")
    return json.loads(payload)


def openai_transcribe(audio_path, api_key, model, language):
    if not api_key:
        raise ValueError("Falta API key de OpenAI para transcribir")

    audio_file = Path(audio_path)
    if not audio_file.exists():
        raise ValueError(f"No existe audio para transcribir: {audio_path}")

    boundary = f"----cw-{uuid.uuid4().hex}"
    content_type = mimetypes.guess_type(str(audio_file))[0] or "application/octet-stream"
    file_bytes = audio_file.read_bytes()

    parts = []

    def add_field(name, value):
        parts.append(f"--{boundary}\r\n".encode("utf-8"))
        parts.append(
            f'Content-Disposition: form-data; name="{name}"\r\n\r\n'.encode("utf-8")
        )
        parts.append(f"{value}\r\n".encode("utf-8"))

    requested_model = model or "whisper-1"
    model_candidates = [requested_model]
    if requested_model != "whisper-1":
        model_candidates.append("whisper-1")

    last_error = None
    for model_name in model_candidates:
        parts = []
        add_field("model", model_name)
        add_field("language", language)

        parts.append(f"--{boundary}\r\n".encode("utf-8"))
        parts.append(
            (
                "Content-Disposition: form-data; name=\"file\"; "
                f"filename=\"{audio_file.name}\"\r\n"
            ).encode("utf-8")
        )
        parts.append(f"Content-Type: {content_type}\r\n\r\n".encode("utf-8"))
        parts.append(file_bytes)
        parts.append("\r\n".encode("utf-8"))
        parts.append(f"--{boundary}--\r\n".encode("utf-8"))
        body = b"".join(parts)

        req = request.Request(
            "https://api.openai.com/v1/audio/transcriptions",
            data=body,
            headers={
                "Authorization": f"Bearer {api_key}",
                "Content-Type": f"multipart/form-data; boundary={boundary}",
            },
            method="POST",
        )

        try:
            with request.urlopen(req, timeout=240) as resp:
                data = _read_json_response(resp)
            text = data.get("text", "").strip()
            if not text:
                raise RuntimeError("OpenAI devolvio transcripcion vacia")
            return text
        except error.HTTPError as http_error:
            detail = http_error.read().decode("utf-8", errors="replace")
            last_error = detail
            if "model_not_found" in detail and model_name != "whisper-1":
                continue
            raise RuntimeError(f"Error OpenAI transcripcion: {detail}") from http_error

    raise RuntimeError(f"Error OpenAI transcripcion: {last_error or 'sin detalle'}")


def split_audio_with_ffmpeg(audio_path, output_dir, ffmpeg_path="", chunk_seconds=CHUNK_SECONDS):
    ffmpeg_bin = ffmpeg_path or shutil.which("ffmpeg")
    if not ffmpeg_bin:
        raise RuntimeError(
            "ffmpeg no esta disponible. Reinstala la app o instala ffmpeg en el sistema."
        )

    output_dir.mkdir(parents=True, exist_ok=True)
    output_pattern = output_dir / "chunk_%03d.mp3"

    command = [
        ffmpeg_bin,
        "-y",
        "-i",
        str(audio_path),
        "-vn",
        "-ac",
        "1",
        "-ar",
        "16000",
        "-b:a",
        "32k",
        "-f",
        "segment",
        "-segment_time",
        str(chunk_seconds),
        str(output_pattern),
    ]

    process = subprocess.run(command, capture_output=True, text=True)
    if process.returncode != 0:
        raise RuntimeError(f"ffmpeg fallo al segmentar audio: {process.stderr.strip()}")

    chunks = sorted(output_dir.glob("chunk_*.mp3"))
    if not chunks:
        raise RuntimeError("No se generaron chunks de audio con ffmpeg")

    return chunks


def convert_audio_to_mp3(audio_path, ffmpeg_path=""):
    source = Path(audio_path)
    if not source.exists():
        raise RuntimeError(f"No existe audio para convertir: {audio_path}")

    ffmpeg_bin = ffmpeg_path or shutil.which("ffmpeg")
    if not ffmpeg_bin:
        raise RuntimeError("ffmpeg no esta disponible para convertir a mp3")

    target = source.with_suffix(".mp3")
    command = [
        ffmpeg_bin,
        "-y",
        "-i",
        str(source),
        "-vn",
        "-ac",
        "1",
        "-ar",
        "16000",
        "-codec:a",
        "libmp3lame",
        "-b:a",
        "64k",
        str(target),
    ]

    process = subprocess.run(command, capture_output=True, text=True)
    if process.returncode != 0:
        raise RuntimeError(f"ffmpeg fallo al convertir a mp3: {process.stderr.strip()}")

    if not target.exists() or target.stat().st_size == 0:
        raise RuntimeError("Conversion a mp3 incompleta o archivo vacio")

    return target


def extract_audio_from_video(video_path, output_dir, ffmpeg_path=""):
    source = Path(video_path)
    if not source.exists():
        raise RuntimeError(f"No existe video para extraer audio: {video_path}")

    ffmpeg_bin = ffmpeg_path or shutil.which("ffmpeg")
    if not ffmpeg_bin:
        raise RuntimeError("ffmpeg no esta disponible para extraer audio de video")

    target = Path(output_dir) / "extracted_audio.wav"
    command = [
        ffmpeg_bin,
        "-y",
        "-i",
        str(source),
        "-vn",
        "-ac",
        "1",
        "-ar",
        "16000",
        str(target),
    ]
    process = subprocess.run(command, capture_output=True, text=True)
    if process.returncode != 0:
        raise RuntimeError(f"ffmpeg fallo al extraer audio: {process.stderr.strip()}")
    if not target.exists() or target.stat().st_size == 0:
        raise RuntimeError("Extraccion de audio de video incompleta")
    return target


def transcribe_with_chunking(audio_path, api_key, model, language, session_dir, ffmpeg_path=""):
    source = Path(audio_path)
    if not source.exists():
        raise RuntimeError(f"No existe audio para transcribir: {audio_path}")

    file_size = source.stat().st_size
    if file_size <= MAX_OPENAI_AUDIO_BYTES:
        try:
            return openai_transcribe(str(source), api_key, model, language)
        except RuntimeError as transcribe_error:
            if "Payload Too Large" not in str(transcribe_error):
                raise

    chunks_dir = Path(session_dir) / "chunks"
    chunks = split_audio_with_ffmpeg(source, chunks_dir, ffmpeg_path=ffmpeg_path)

    transcript_parts = []
    total = len(chunks)
    for index, chunk in enumerate(chunks, start=1):
        chunk_text = openai_transcribe(str(chunk), api_key, model, language)
        transcript_parts.append(f"[Parte {index}/{total}]\n{chunk_text}")

    return "\n\n".join(transcript_parts).strip()


def openai_summarize(transcript_text, api_key, model, summary_context=""):
    if not api_key:
        raise ValueError("Falta API key de OpenAI para resumir")

    system_prompt = (
        "Eres un asistente que resume reuniones en espanol de forma estructurada y fiel al contenido."
    )
    user_prompt = (
        "Genera un resumen con estas secciones exactas en markdown:\n"
        "## Resumen general\n"
        "## Objetivos\n"
        "## Temas tratados\n"
        "## Problematicas\n"
        "## Acuerdos\n"
        "## Pendientes\n"
        "Si una seccion no aparece en la conversacion, escribe 'No identificado en la conversacion'.\n\n"
        f"Transcripcion:\n{transcript_text}"
    )

    if summary_context and summary_context.strip():
        user_prompt += (
            "\n\nContexto y expectativas del usuario para el resumen:\n"
            f"{summary_context.strip()}\n"
            "Prioriza este contexto sin inventar datos no presentes en la transcripcion."
        )

    body = json.dumps(
        {
            "model": model,
            "input": [
                {"role": "system", "content": [{"type": "input_text", "text": system_prompt}]},
                {"role": "user", "content": [{"type": "input_text", "text": user_prompt}]},
            ],
            "temperature": 0.2,
        }
    ).encode("utf-8")

    req = request.Request(
        "https://api.openai.com/v1/responses",
        data=body,
        headers={
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
        },
        method="POST",
    )

    try:
        with request.urlopen(req, timeout=180) as resp:
            data = _read_json_response(resp)
    except error.HTTPError as http_error:
        detail = http_error.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"Error OpenAI resumen: {detail}") from http_error

    summary = (data.get("output_text") or "").strip()

    if not summary:
        output_items = data.get("output") or []
        chunks = []
        for item in output_items:
            content_items = item.get("content") or []
            for content in content_items:
                text_value = content.get("text")
                if text_value:
                    chunks.append(text_value)
        summary = "\n".join(chunks).strip()

    if not summary:
        # Fallback a Chat Completions para mayor compatibilidad entre cuentas/modelos.
        fallback_body = json.dumps(
            {
                "model": model,
                "messages": [
                    {"role": "system", "content": system_prompt},
                    {"role": "user", "content": user_prompt},
                ],
                "temperature": 0.2,
            }
        ).encode("utf-8")

        fallback_req = request.Request(
            "https://api.openai.com/v1/chat/completions",
            data=fallback_body,
            headers={
                "Authorization": f"Bearer {api_key}",
                "Content-Type": "application/json",
            },
            method="POST",
        )

        try:
            with request.urlopen(fallback_req, timeout=180) as resp:
                fallback_data = _read_json_response(resp)
            choices = fallback_data.get("choices") or []
            if choices:
                summary = ((choices[0].get("message") or {}).get("content") or "").strip()
        except error.HTTPError as http_error:
            detail = http_error.read().decode("utf-8", errors="replace")
            raise RuntimeError(f"Error OpenAI resumen (fallback): {detail}") from http_error

    if not summary:
        raise RuntimeError("OpenAI devolvio resumen vacio")
    return summary


def run_postprocess(args):
    session_dir = Path(args.session_dir)
    session_dir.mkdir(parents=True, exist_ok=True)

    transcript_path = session_dir / "transcript.md"
    summary_path = session_dir / "summary.md"
    metadata_path = session_dir / "metadata.json"

    if args.provider != "openai":
        raise ValueError(f"Proveedor no soportado todavia en pipeline real: {args.provider}")

    original_audio_path = args.audio_path
    transcription_input_path = original_audio_path

    if args.source_type == "video":
        extracted = extract_audio_from_video(args.source_path or args.audio_path, args.session_dir, ffmpeg_path=args.ffmpeg_path)
        transcription_input_path = str(extracted)

    transcript_text = transcribe_with_chunking(
        audio_path=transcription_input_path,
        api_key=args.api_key,
        model=args.transcription_model,
        language=args.language,
        session_dir=args.session_dir,
        ffmpeg_path=args.ffmpeg_path,
    )
    summary_text = openai_summarize(
        transcript_text=transcript_text,
        api_key=args.api_key,
        model=args.summary_model,
        summary_context=args.summary_context,
    )

    transcript_path.write_text(
        "# Transcripcion\n\n"
        f"Sesion: {args.session_name}\n\n"
        f"{transcript_text}\n",
        encoding="utf-8",
    )

    summary_path.write_text(
        "# Resumen\n\n" f"{summary_text}\n",
        encoding="utf-8",
    )

    final_audio_path = original_audio_path
    conversion_status = "not_attempted"
    conversion_warning = ""
    try:
        mp3_source = transcription_input_path if args.source_type == "video" else original_audio_path
        mp3_path = convert_audio_to_mp3(mp3_source, ffmpeg_path=args.ffmpeg_path)
        final_audio_path = str(mp3_path)
        conversion_status = "converted"
        try:
            if args.source_type != "video":
                Path(original_audio_path).unlink(missing_ok=True)
            if args.source_type == "video":
                Path(transcription_input_path).unlink(missing_ok=True)
        except OSError as delete_error:
            conversion_warning = f"No se pudo borrar audio original: {delete_error}"
    except Exception as conversion_error:
        conversion_status = "fallback_original"
        conversion_warning = str(conversion_error)

    metadata_path.write_text(
        json.dumps(
            {
                "generatedAt": now_iso(),
                "provider": args.provider,
                "audioPath": final_audio_path,
                "originalAudioPath": original_audio_path,
                "transcriptionInputPath": transcription_input_path,
                "sourcePath": args.source_path,
                "sourceType": args.source_type,
                "ingestionMode": args.ingestion_mode,
                "audioConversionStatus": conversion_status,
                "audioConversionWarning": conversion_warning,
                "language": args.language,
                "transcriptionModel": args.transcription_model,
                "summaryModel": args.summary_model,
                "summaryContext": args.summary_context,
            },
            ensure_ascii=True,
            indent=2,
        ),
        encoding="utf-8",
    )

    print(
        json.dumps(
            {
                "transcriptPath": str(transcript_path),
                "summaryPath": str(summary_path),
                "metadataPath": str(metadata_path),
                "audioPath": final_audio_path,
                "audioConversionStatus": conversion_status,
                "audioConversionWarning": conversion_warning,
            },
            ensure_ascii=True,
        )
    )


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--task", required=True)
    parser.add_argument("--session-dir", required=True)
    parser.add_argument("--session-name", required=True)
    parser.add_argument("--provider", default="openai")
    parser.add_argument("--audio-path", default="")
    parser.add_argument("--source-path", default="")
    parser.add_argument("--source-type", default="audio")
    parser.add_argument("--ingestion-mode", default="live_capture")
    parser.add_argument("--api-key", default="")
    parser.add_argument("--language", default="es")
    parser.add_argument("--transcription-model", default="whisper-1")
    parser.add_argument("--summary-model", default="gpt-4o-mini")
    parser.add_argument("--summary-context", default="")
    parser.add_argument("--ffmpeg-path", default="")
    args = parser.parse_args()

    if args.task == "postprocess":
        run_postprocess(args)
        return

    raise ValueError(f"Unsupported task: {args.task}")


if __name__ == "__main__":
    main()
