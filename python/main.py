import argparse
import json
import mimetypes
import os
import re
import shutil
import subprocess
import sys
import uuid
from datetime import datetime, timezone
from pathlib import Path
from urllib import error, request

# On Windows, stdin/stdout/stderr default to the system codepage (e.g. cp1252) when piped,
# not UTF-8, which mangles accented/special characters exchanged with the Node parent process
# (JSON payloads on stdin, JSON/text on stdout). Force UTF-8 explicitly so the whole pipeline
# (chat questions, transcript/summary text with accents, etc.) round-trips correctly.
for _stream in (sys.stdin, sys.stdout, sys.stderr):
    if hasattr(_stream, 'reconfigure'):
        _stream.reconfigure(encoding='utf-8')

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

    # Un recurso subido que ya es MP3 no se reconvierte: ffmpeg no puede escribir sobre el mismo
    # archivo que esta leyendo, y antes eso dejaba un error largo de ffmpeg en la sesion.
    if source.suffix.lower() == ".mp3":
        return source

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


def strip_wrapping_code_fence(text):
    """Quita el bloque ```markdown ... ``` cuando el modelo envuelve TODO el resumen en uno.

    Algunos modelos devuelven el markdown dentro de un bloque de codigo; asi la app lo mostraba como
    codigo en vez de con formato, y el indice del chat recibia el texto con esas marcas.
    """
    match = re.match(r"^\s*```(markdown|md)?[ \t]*\r?\n(.*?)\r?\n```\s*$", text or "", re.S)
    if not match:
        return text
    inner = match.group(2)
    # Sin etiqueta de lenguaje solo se desenvuelve si adentro no hay otros bloques de codigo.
    if not match.group(1) and "```" in inner:
        return text
    return inner.strip()


# Los modelos razonadores (serie o, gpt-5.x) piensan antes de responder: con una transcripcion larga la
# respuesta puede tardar varios minutos. El limite total del procesamiento lo controla el proceso
# principal (process-manager.service.js).
OPENAI_SUMMARY_TIMEOUT_SECONDS = 900


def _is_unsupported_temperature(detail):
    text = (detail or "").lower()
    return "temperature" in text and ("unsupported" in text or "not supported" in text or "only the default" in text)


def _openai_post_json(url, payload, api_key, error_label, timeout=OPENAI_SUMMARY_TIMEOUT_SECONDS):
    """POST a OpenAI. Si el modelo rechaza 'temperature' (los razonadores solo aceptan el valor por
    defecto), reintenta una vez sin ese parametro en vez de fallar."""
    attempt_payload = dict(payload)
    while True:
        req = request.Request(
            url,
            data=json.dumps(attempt_payload).encode("utf-8"),
            headers={"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"},
            method="POST",
        )
        try:
            with request.urlopen(req, timeout=timeout) as resp:
                return _read_json_response(resp)
        except error.HTTPError as http_error:
            detail = http_error.read().decode("utf-8", errors="replace")
            if "temperature" in attempt_payload and _is_unsupported_temperature(detail):
                attempt_payload.pop("temperature")
                continue
            raise RuntimeError(f"{error_label}: {detail}") from http_error


def openai_summarize(transcript_text, api_key, model, summary_context=""):
    if not api_key:
        raise ValueError("Falta API key de OpenAI para resumir")

    system_prompt = (
        "Eres un asistente experto en resumir reuniones de trabajo en espanol. Tu resumen debe ser "
        "completo, detallado y absolutamente fiel al contenido de la transcripcion: nunca inventes "
        "datos, nombres, cifras ni decisiones que no esten presentes en ella. No seas generico ni "
        "breve por defecto: cubre todos los temas, participantes y detalles relevantes que aparezcan "
        "en la conversacion. Responde siempre en markdown bien formateado, usando tablas cuando "
        "resulten la forma mas clara de presentar la informacion (por ejemplo, listas de actividades "
        "por persona)."
    )

    has_custom_instructions = bool(summary_context and summary_context.strip())

    if has_custom_instructions:
        # Cuando el usuario da instrucciones propias, esas instrucciones SON la estructura del
        # resumen (secciones, tablas, orden, agrupaciones) -- no se le superponen a una plantilla
        # fija generica. Antes esta funcion siempre forzaba 6 secciones fijas y solo anexaba el
        # contexto del usuario como una nota de "prioridad", lo que producia resumenes genericos
        # que ignoraban instrucciones especificas (ej. tablas por persona, secciones custom).
        user_prompt = (
            "El usuario dejo instrucciones especificas sobre como debe estructurarse este resumen "
            "(que secciones incluir, en que orden, si debe llevar tablas, que agrupar por persona, "
            "que temas priorizar, etc.). Sigue esas instrucciones al pie de la letra como la "
            "estructura principal y unica del resumen -- no uses en su lugar una plantilla generica "
            "de secciones fijas. Si las instrucciones piden una tabla, genera una tabla markdown real "
            "con filas y columnas. Si piden agrupar por participante, agrupa por participante. Si "
            "piden una seccion especifica (por ejemplo sobre infraestructura, riesgos o bloqueos), "
            "extrae y desarrolla esa seccion con todo el detalle que la transcripcion permita.\n\n"
            f"Instrucciones del usuario para este resumen:\n{summary_context.strip()}\n\n"
            f"Transcripcion completa de la reunion:\n{transcript_text}"
        )
    else:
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

    data = _openai_post_json(
        "https://api.openai.com/v1/responses",
        {
            "model": model,
            "input": [
                {"role": "system", "content": [{"type": "input_text", "text": system_prompt}]},
                {"role": "user", "content": [{"type": "input_text", "text": user_prompt}]},
            ],
            "temperature": 0.2,
        },
        api_key,
        "Error OpenAI resumen",
    )

    summary = (data.get("output_text") or "").strip()

    if not summary:
        # La API REST no trae "output_text" (es un atajo de los SDK): el texto esta en los items de
        # tipo "message". Los modelos razonadores agregan ademas items "reasoning", que se ignoran.
        chunks = []
        for item in data.get("output") or []:
            if item.get("type", "message") != "message":
                continue
            for content in item.get("content") or []:
                text_value = content.get("text")
                if text_value:
                    chunks.append(text_value)
        summary = "\n".join(chunks).strip()

    if not summary:
        # Fallback a Chat Completions para mayor compatibilidad entre cuentas/modelos.
        fallback_data = _openai_post_json(
            "https://api.openai.com/v1/chat/completions",
            {
                "model": model,
                "messages": [
                    {"role": "system", "content": system_prompt},
                    {"role": "user", "content": user_prompt},
                ],
                "temperature": 0.2,
            },
            api_key,
            "Error OpenAI resumen (fallback)",
        )
        choices = fallback_data.get("choices") or []
        if choices:
            summary = ((choices[0].get("message") or {}).get("content") or "").strip()

    summary = strip_wrapping_code_fence(summary)
    if not summary:
        raise RuntimeError("OpenAI devolvio resumen vacio")
    return summary


def probe_duration_seconds(media_path, ffmpeg_path=""):
    """Best-effort audio/video duration probe using ffmpeg's own stderr metadata
    (avoids depending on ffprobe, which isn't bundled by ffmpeg-static)."""
    ffmpeg_bin = ffmpeg_path or shutil.which("ffmpeg")
    if not ffmpeg_bin:
        return None
    try:
        process = subprocess.run(
            [ffmpeg_bin, "-i", str(media_path)],
            capture_output=True,
            text=True,
            timeout=30,
        )
    except (OSError, subprocess.TimeoutExpired):
        return None

    output = process.stderr or ""
    match = re.search(r"Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)", output)
    if not match:
        return None

    hours, minutes, seconds = match.groups()
    total = int(round(float(hours) * 3600 + float(minutes) * 60 + float(seconds)))
    return total if total > 0 else None


def run_postprocess(args):
    session_dir = Path(args.session_dir)
    session_dir.mkdir(parents=True, exist_ok=True)

    transcript_path = session_dir / "transcript.md"
    summary_path = session_dir / "summary.md"
    metadata_path = session_dir / "metadata.json"

    if args.transcription_provider != "openai":
        raise ValueError(f"Proveedor de transcripcion no soportado todavia en pipeline real: {args.transcription_provider}")
    if args.summary_provider != "openai":
        raise ValueError(f"Proveedor de resumen no soportado todavia en pipeline real: {args.summary_provider}")

    original_audio_path = args.audio_path
    transcription_input_path = original_audio_path

    if args.source_type == "video":
        extracted = extract_audio_from_video(args.source_path or args.audio_path, args.session_dir, ffmpeg_path=args.ffmpeg_path)
        transcription_input_path = str(extracted)

    duration_seconds = probe_duration_seconds(args.source_path or original_audio_path, ffmpeg_path=args.ffmpeg_path)

    transcript_text = transcribe_with_chunking(
        audio_path=transcription_input_path,
        api_key=args.transcription_api_key,
        model=args.transcription_model,
        language=args.language,
        session_dir=args.session_dir,
        ffmpeg_path=args.ffmpeg_path,
    )
    summary_text = openai_summarize(
        transcript_text=transcript_text,
        api_key=args.summary_api_key,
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
            # Nunca borrar el original si la "conversion" devolvio el mismo archivo (ya era MP3).
            if args.source_type != "video" and Path(original_audio_path).resolve() != Path(mp3_path).resolve():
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
                "transcriptionProvider": args.transcription_provider,
                "summaryProvider": args.summary_provider,
                "audioPath": final_audio_path,
                "originalAudioPath": original_audio_path,
                "transcriptionInputPath": transcription_input_path,
                "sourcePath": args.source_path,
                "sourceType": args.source_type,
                "ingestionMode": args.ingestion_mode,
                "audioConversionStatus": conversion_status,
                "audioConversionWarning": conversion_warning,
                "durationSeconds": duration_seconds,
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
                "durationSeconds": duration_seconds,
            },
            ensure_ascii=True,
        )
    )


def _openai_compatible_embed(texts, base_url, api_key, model):
    url = base_url.rstrip("/") + "/v1/embeddings"
    headers = {"Content-Type": "application/json"}
    if api_key:
        headers["Authorization"] = f"Bearer {api_key}"
    body = json.dumps({"input": texts, "model": model}).encode("utf-8")

    req = request.Request(url, data=body, headers=headers, method="POST")
    try:
        with request.urlopen(req, timeout=120) as resp:
            data = _read_json_response(resp)
    except error.HTTPError as http_error:
        detail = http_error.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"Error embeddings: {detail}") from http_error

    items = sorted(data.get("data", []), key=lambda item: item.get("index", 0))
    return [item.get("embedding") for item in items]


def _ollama_embed(texts, base_url, model):
    url = base_url.rstrip("/") + "/api/embed"
    body = json.dumps({"model": model, "input": texts}).encode("utf-8")

    req = request.Request(url, data=body, headers={"Content-Type": "application/json"}, method="POST")
    try:
        with request.urlopen(req, timeout=120) as resp:
            data = _read_json_response(resp)
    except error.HTTPError as http_error:
        detail = http_error.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"Error embeddings Ollama: {detail}") from http_error

    return data.get("embeddings", [])


# Las sesiones largas generan cientos de fragmentos; mandarlos en una sola peticion puede pasar el
# limite de tiempo (sobre todo con Ollama local) o el maximo de entradas por peticion del proveedor.
EMBED_BATCH_SIZE = 64


def _embed_in_batches(embed_fn, texts):
    embeddings = []
    for start in range(0, len(texts), EMBED_BATCH_SIZE):
        batch = texts[start:start + EMBED_BATCH_SIZE]
        batch_embeddings = embed_fn(batch)
        if len(batch_embeddings) != len(batch):
            raise RuntimeError(
                f"El proveedor de embeddings devolvio {len(batch_embeddings)} vectores para {len(batch)} textos"
            )
        embeddings.extend(batch_embeddings)
    return embeddings


def run_embed(args):
    payload = json.loads(sys.stdin.read() or "{}")
    texts = payload.get("texts") or []

    if not texts:
        print(json.dumps({"embeddings": []}))
        return

    try:
        provider = args.embeddings_provider
        if provider == "openai":
            if not args.embeddings_api_key:
                raise ValueError("Falta API key de embeddings")
            embeddings = _embed_in_batches(
                lambda batch: _openai_compatible_embed(batch, "https://api.openai.com", args.embeddings_api_key, args.embeddings_model),
                texts,
            )
        elif provider == "ollama":
            base_url = args.embeddings_base_url or "http://localhost:11434"
            embeddings = _embed_in_batches(lambda batch: _ollama_embed(batch, base_url, args.embeddings_model), texts)
        elif provider == "custom":
            if not args.embeddings_base_url:
                raise ValueError("Falta URL base para proveedor custom de embeddings")
            embeddings = _embed_in_batches(
                lambda batch: _openai_compatible_embed(batch, args.embeddings_base_url, args.embeddings_api_key, args.embeddings_model),
                texts,
            )
        else:
            raise ValueError(f"Proveedor de embeddings no soportado: {provider}")

        print(json.dumps({"embeddings": embeddings}))
    except Exception as embed_error:
        print(json.dumps({"error": str(embed_error)}))
        sys.exit(1)


def _sse_data_lines(resp):
    for raw_line in resp:
        line = raw_line.decode("utf-8", errors="replace").strip()
        if not line or not line.startswith("data:"):
            continue
        data_str = line[len("data:"):].strip()
        if data_str == "[DONE]":
            return
        yield data_str


def _stream_openai_compatible(base_url, api_key, model, messages):
    url = base_url.rstrip("/") + "/v1/chat/completions"
    headers = {"Content-Type": "application/json"}
    if api_key:
        headers["Authorization"] = f"Bearer {api_key}"
    body = json.dumps({"model": model, "messages": messages, "stream": True}).encode("utf-8")

    req = request.Request(url, data=body, headers=headers, method="POST")
    try:
        # Un modelo razonador puede tardar en mandar el primer fragmento mientras piensa.
        resp = request.urlopen(req, timeout=300)
    except error.HTTPError as http_error:
        detail = http_error.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"Error chat: {detail}") from http_error

    with resp:
        for data_str in _sse_data_lines(resp):
            try:
                event = json.loads(data_str)
            except json.JSONDecodeError:
                continue
            choices = event.get("choices") or []
            if not choices:
                continue
            delta = choices[0].get("delta") or {}
            text = delta.get("content")
            if text:
                yield text


def _stream_anthropic(api_key, model, system_prompt, messages):
    if not api_key:
        raise ValueError("Falta API key de Anthropic para el chat")

    url = "https://api.anthropic.com/v1/messages"
    headers = {
        "Content-Type": "application/json",
        "x-api-key": api_key,
        "anthropic-version": "2023-06-01",
    }
    body = json.dumps(
        {
            "model": model,
            # 1024 cortaba las respuestas largas (p. ej. listas de pendientes por persona).
            "max_tokens": 4096,
            "system": system_prompt,
            "messages": messages,
            "stream": True,
        }
    ).encode("utf-8")

    req = request.Request(url, data=body, headers=headers, method="POST")
    try:
        resp = request.urlopen(req, timeout=180)
    except error.HTTPError as http_error:
        detail = http_error.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"Error chat Anthropic: {detail}") from http_error

    with resp:
        current_event = None
        for raw_line in resp:
            line = raw_line.decode("utf-8", errors="replace").strip()
            if not line:
                current_event = None
                continue
            if line.startswith("event:"):
                current_event = line[len("event:"):].strip()
                continue
            if line.startswith("data:"):
                data_str = line[len("data:"):].strip()
                try:
                    event_data = json.loads(data_str)
                except json.JSONDecodeError:
                    continue
                if current_event == "content_block_delta":
                    delta = event_data.get("delta") or {}
                    if delta.get("type") == "text_delta":
                        text = delta.get("text")
                        if text:
                            yield text
                elif current_event == "message_stop":
                    return


def _stream_ollama(base_url, model, messages):
    url = base_url.rstrip("/") + "/api/chat"
    body = json.dumps({"model": model, "messages": messages, "stream": True}).encode("utf-8")

    req = request.Request(url, data=body, headers={"Content-Type": "application/json"}, method="POST")
    try:
        resp = request.urlopen(req, timeout=180)
    except error.HTTPError as http_error:
        detail = http_error.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"Error chat Ollama: {detail}") from http_error

    with resp:
        for raw_line in resp:
            line = raw_line.decode("utf-8", errors="replace").strip()
            if not line:
                continue
            try:
                event = json.loads(line)
            except json.JSONDecodeError:
                continue
            message = event.get("message") or {}
            text = message.get("content")
            if text:
                yield text
            if event.get("done"):
                return


def _build_context_block(context_items):
    if not context_items:
        return "No hay fragmentos de contexto disponibles."
    source_labels = {"transcript": "transcripcion", "summary": "resumen"}
    parts = []
    for item in context_items:
        session_name = item.get("sessionName", "Sesion desconocida")
        session_date = item.get("sessionDate") or "fecha desconocida"
        source = source_labels.get(item.get("source", ""), item.get("source", ""))
        text = item.get("text", "")
        parts.append(f"[Sesion: {session_name} | Fecha: {session_date} | {source}]\n{text}")
    return "\n\n".join(parts)


def _build_sessions_block(sessions):
    if not sessions:
        return "No hay reuniones indexadas."
    lines = [f"- {item.get('date') or 'fecha desconocida'}: {item.get('name', '')}" for item in sessions]
    return "\n".join(lines)


def _history_messages(history):
    return [
        {"role": item.get("role"), "content": item.get("content")}
        for item in history or []
        if item.get("role") in ("user", "assistant") and item.get("content")
    ]


def run_chat_stream(args):
    payload = json.loads(sys.stdin.read() or "{}")
    question = payload.get("question", "")
    context_items = payload.get("context", [])
    history = payload.get("history", [])

    sessions = payload.get("sessions", [])
    today = payload.get("today", "")

    system_prompt = (
        "Eres un asistente que responde preguntas sobre reuniones grabadas y resumidas. "
        "Responde solo con base en el CONTEXTO proporcionado, citando el nombre y la fecha de la "
        "sesion de la que proviene cada dato relevante. Usa las fechas para ubicar las reuniones en "
        "el tiempo (por ejemplo, para saber cual es la ultima o la anterior). Si el contexto no tiene "
        "informacion suficiente para responder, dilo explicitamente en espanol en vez de inventar "
        "datos; si la pregunta es sobre una reunion de la lista cuyo contenido no aparece en el "
        "contexto, sugiere preguntar desde el chat de esa sesion.\n\n"
        f"FECHA DE HOY: {today or 'desconocida'}\n\n"
        f"REUNIONES DISPONIBLES (fecha: nombre):\n{_build_sessions_block(sessions)}\n\n"
        f"CONTEXTO:\n{_build_context_block(context_items)}"
    )

    try:
        provider = args.chat_provider
        model = args.chat_model

        if provider == "anthropic":
            messages = _history_messages(history)
            messages.append({"role": "user", "content": question})
            stream = _stream_anthropic(args.chat_api_key, model, system_prompt, messages)
        elif provider == "ollama":
            base_url = args.chat_base_url or "http://localhost:11434"
            messages = [{"role": "system", "content": system_prompt}]
            messages.extend(_history_messages(history))
            messages.append({"role": "user", "content": question})
            stream = _stream_ollama(base_url, model, messages)
        elif provider in ("openai", "custom"):
            base_url = "https://api.openai.com" if provider == "openai" else args.chat_base_url
            if provider == "custom" and not base_url:
                raise ValueError("Falta URL base para proveedor custom de chat")
            messages = [{"role": "system", "content": system_prompt}]
            messages.extend(_history_messages(history))
            messages.append({"role": "user", "content": question})
            stream = _stream_openai_compatible(base_url, args.chat_api_key, model, messages)
        else:
            raise ValueError(f"Proveedor de chat no soportado: {provider}")

        for fragment in stream:
            print(json.dumps({"type": "delta", "text": fragment}))
            sys.stdout.flush()

        print(json.dumps({"type": "done"}))
        sys.stdout.flush()
    except Exception as chat_error:
        print(json.dumps({"type": "error", "message": str(chat_error)}))
        sys.stdout.flush()
        sys.exit(1)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--task", required=True)
    parser.add_argument("--session-dir", required=True)
    parser.add_argument("--session-name", required=True)
    parser.add_argument("--audio-path", default="")
    parser.add_argument("--source-path", default="")
    parser.add_argument("--source-type", default="audio")
    parser.add_argument("--ingestion-mode", default="live_capture")
    parser.add_argument("--language", default="es")
    parser.add_argument("--transcription-provider", default="openai")
    parser.add_argument("--transcription-base-url", default="")
    parser.add_argument("--transcription-model", default="whisper-1")
    parser.add_argument("--summary-provider", default="openai")
    parser.add_argument("--summary-base-url", default="")
    parser.add_argument("--summary-model", default="gpt-4o-mini")
    parser.add_argument("--summary-context", default="")
    parser.add_argument("--ffmpeg-path", default="")
    parser.add_argument("--embeddings-provider", default="")
    parser.add_argument("--embeddings-base-url", default="")
    parser.add_argument("--embeddings-model", default="")
    parser.add_argument("--chat-provider", default="")
    parser.add_argument("--chat-base-url", default="")
    parser.add_argument("--chat-model", default="")
    args = parser.parse_args()

    # Las API keys llegan por variables de entorno y no como argumentos: la linea de comandos de un
    # proceso la puede leer cualquier programa del equipo (Administrador de tareas, WMI, etc.).
    args.transcription_api_key = os.environ.get("ADCAGI_TRANSCRIPTION_API_KEY", "")
    args.summary_api_key = os.environ.get("ADCAGI_SUMMARY_API_KEY", "")
    args.embeddings_api_key = os.environ.get("ADCAGI_EMBEDDINGS_API_KEY", "")
    args.chat_api_key = os.environ.get("ADCAGI_CHAT_API_KEY", "")

    if args.task == "postprocess":
        run_postprocess(args)
        return

    if args.task == "embed":
        run_embed(args)
        return

    if args.task == "chat-stream":
        run_chat_stream(args)
        return

    raise ValueError(f"Unsupported task: {args.task}")


if __name__ == "__main__":
    main()
