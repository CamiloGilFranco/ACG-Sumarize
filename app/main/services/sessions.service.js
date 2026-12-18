const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const VALID_AUDIO_MODES = new Set(['mic', 'system', 'both']);
const RECORDING_STATUSES = new Set(['created', 'recording', 'paused']);
const RECORDING_AUDIO_FILES = ['audio.webm', 'audio.ogg'];

function recordingAudioPath(sessionDir, mimeType) {
  const extension = String(mimeType || '').includes('ogg') ? 'ogg' : 'webm';
  return path.join(sessionDir, `audio.${extension}`);
}

function findRecordedAudio(sessionDir) {
  if (!sessionDir) return null;
  for (const fileName of RECORDING_AUDIO_FILES) {
    const candidate = path.join(sessionDir, fileName);
    try {
      if (fs.statSync(candidate).size > 0) {
        return candidate;
      }
    } catch (_error) {
      // no existe: probar el siguiente formato
    }
  }
  return null;
}

function nowIso() {
  return new Date().toISOString();
}

function formatSessionDirName(sessionName, date) {
  const safeName = sessionName
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  const stamp = date.replace(/[:.]/g, '-');
  return `${stamp}_${safeName || 'session'}`;
}

function rowFromExec(result) {
  if (!result.length || !result[0].values.length) {
    return null;
  }
  const { columns, values } = result[0];
  const rowValues = values[0];
  const row = {};
  columns.forEach((column, index) => {
    row[column] = rowValues[index];
  });
  return row;
}

function rowsFromExec(result) {
  if (!result.length || !result[0].values.length) {
    return [];
  }
  const { columns, values } = result[0];
  return values.map((rowValues) => {
    const row = {};
    columns.forEach((column, index) => {
      row[column] = rowValues[index];
    });
    return row;
  });
}

function mapSession(row) {
  return {
    id: row.id,
    name: row.name,
    audioMode: row.audio_mode,
    status: row.status,
    providerUsed: row.provider_used,
    micDeviceId: row.mic_device_id,
    micDeviceLabel: row.mic_device_label,
    systemSourceId: row.system_source_id,
    systemSourceLabel: row.system_source_label,
    summaryContext: row.summary_context,
    ingestionMode: row.ingestion_mode,
    sourcePath: row.source_path,
    sourceType: row.source_type,
    startedAt: row.started_at,
    endedAt: row.ended_at,
    durationSeconds: row.duration_seconds,
    sessionDir: row.session_dir,
    audioPath: row.audio_path,
    transcriptPath: row.transcript_path,
    summaryPath: row.summary_path,
    metadataPath: row.metadata_path,
    errorCode: row.error_code,
    errorMessage: row.error_message,
    indexToChat: Boolean(row.index_to_chat),
    embeddingsStatus: row.embeddings_status,
    embeddingsError: row.embeddings_error,
    embeddingsIndexedAt: row.embeddings_indexed_at,
    embeddingsModelUsed: row.embeddings_model_used,
    embeddingsProviderUsed: row.embeddings_provider_used,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function createSessionsService(options) {
  const db = options?.db;
  const settingsService = options?.settingsService;
  const processManager = options?.processManager;
  const ragService = options?.ragService;
  const persist = options?.persist;
  const emit = options?.emit;
  const activeRecordings = new Map();
  const AUDIO_EXTENSIONS = new Set(['.mp3', '.wav', '.m4a', '.ogg', '.webm', '.flac']);
  const VIDEO_EXTENSIONS = new Set(['.mp4', '.mkv', '.mov', '.webm']);

  const detectSourceType = (filePath) => {
    const ext = path.extname(filePath || '').toLowerCase();
    if (VIDEO_EXTENSIONS.has(ext)) return 'video';
    if (AUDIO_EXTENSIONS.has(ext)) return 'audio';
    return '';
  };

  const getElapsedSeconds = (recordingState) => {
    if (!recordingState) return 0;
    const nowMs = Date.now();
    const pausedMs = recordingState.pausedDurationMs || 0;
    const currentPauseMs = recordingState.pauseStartedAtMs
      ? nowMs - recordingState.pauseStartedAtMs
      : 0;
    const elapsedMs = nowMs - recordingState.startedAtMs - pausedMs - currentPauseMs;
    return Math.max(0, Math.floor(elapsedMs / 1000));
  };

  const stopTickInterval = (sessionId) => {
    const state = activeRecordings.get(sessionId);
    if (state?.tickInterval) {
      clearInterval(state.tickInterval);
      state.tickInterval = null;
    }
  };

  const startTickInterval = (sessionId) => {
    stopTickInterval(sessionId);
    const tickInterval = setInterval(() => {
      const current = api.getById(sessionId);
      if (!current || (current.status !== 'recording' && current.status !== 'paused')) {
        stopTickInterval(sessionId);
        return;
      }

      const state = activeRecordings.get(sessionId);
      const elapsed = getElapsedSeconds(state);

      if (typeof emit === 'function') {
        emit('session:recordingTick', { sessionId, elapsedSeconds: elapsed, status: current.status });
      }
    }, 1000);
    // El contador no debe mantener vivo el proceso por si solo (p. ej. en los tests).
    tickInterval.unref?.();

    const state = activeRecordings.get(sessionId) || {};
    activeRecordings.set(sessionId, { ...state, tickInterval });
  };

  // Cada ejecucion del procesamiento recibe un numero; si mientras tanto la sesion se borra o se
  // vuelve a lanzar, el resultado de la ejecucion vieja se descarta en vez de pisar el estado.
  const processingRuns = new Map();
  const isStaleRun = (sessionId, runId) => processingRuns.get(sessionId) !== runId || !api.getById(sessionId);

  const runProcessingForSession = async (sessionId) => {
    const current = (api.getById && api.getById(sessionId)) || null;
    if (!current || current.status !== 'processing') {
      return;
    }
    const runId = (processingRuns.get(sessionId) || 0) + 1;
    processingRuns.set(sessionId, runId);

    try {
      let output;
      if (processManager) {
        const settings = settingsService.getForProcessing();
        output = await processManager.runPostProcessing({
          sessionId,
          durationSeconds: current.durationSeconds,
          sessionDir: current.sessionDir,
          sessionName: current.name,
          audioPath: current.audioPath,
          sourcePath: current.sourcePath || current.audioPath,
          sourceType: current.sourceType || 'audio',
          ingestionMode: current.ingestionMode || 'live_capture',
          summaryContext: current.summaryContext || '',
          language: settings?.language || 'es',
          transcriptionProvider: settings?.transcriptionProvider || 'openai',
          transcriptionApiKey: settings?.transcriptionApiKey || '',
          transcriptionBaseUrl: settings?.transcriptionBaseUrl || '',
          transcriptionModel: settings?.transcriptionModel || 'whisper-1',
          summaryProvider: settings?.summaryProvider || 'openai',
          summaryApiKey: settings?.summaryApiKey || '',
          summaryBaseUrl: settings?.summaryBaseUrl || '',
          summaryModel: settings?.summaryModel || 'gpt-4o-mini',
        });
      } else {
        const transcriptPath = path.join(current.sessionDir, 'transcript.md');
        const summaryPath = path.join(current.sessionDir, 'summary.md');
        const metadataPath = path.join(current.sessionDir, 'metadata.json');
        fs.writeFileSync(transcriptPath, '# Transcripcion\n\nPlaceholder');
        fs.writeFileSync(summaryPath, '# Resumen\n\nPlaceholder');
        fs.writeFileSync(metadataPath, JSON.stringify({ sessionId }, null, 2));
        output = { transcriptPath, summaryPath, metadataPath };
      }

      if (isStaleRun(sessionId, runId)) {
        return;
      }

      const updateAt = nowIso();
      // Live recordings already have an accurate wall-clock duration set in stopRecording();
      // only fall back to the ffmpeg-probed duration (from postprocessing) when that's missing,
      // which is the case for uploaded resources (never had a "recording" phase).
      const durationSeconds =
        current.durationSeconds && current.durationSeconds > 0
          ? current.durationSeconds
          : output.durationSeconds || current.durationSeconds || null;

      db.run(
        'UPDATE sessions SET status = ?, audio_path = ?, transcript_path = ?, summary_path = ?, metadata_path = ?, duration_seconds = ?, error_message = ?, updated_at = ? WHERE id = ?',
        [
          'completed',
          output.audioPath || current.audioPath,
          output.transcriptPath,
          output.summaryPath,
          output.metadataPath,
          durationSeconds,
          output.audioConversionWarning || null,
          updateAt,
          sessionId,
        ]
      );

      if (typeof persist === 'function') {
        persist();
      }

      if (typeof emit === 'function') {
        emit('session:statusChanged', { sessionId, status: 'completed' });
        emit('processing:completed', { sessionId });
      }

      if (ragService) {
        if (current.indexToChat) {
          ragService.indexSession(sessionId).catch(() => {});
        } else {
          db.run('UPDATE sessions SET embeddings_status = ? WHERE id = ?', ['not_requested', sessionId]);
          if (typeof persist === 'function') {
            persist();
          }
        }
      }
    } catch (error) {
      if (isStaleRun(sessionId, runId)) {
        return;
      }
      console.error(`Processing failed for session ${sessionId}:`, error);
      const updateAt = nowIso();
      db.run(
        'UPDATE sessions SET status = ?, error_message = ?, updated_at = ? WHERE id = ?',
        ['error', String(error.message || error), updateAt, sessionId]
      );
      if (typeof persist === 'function') {
        persist();
      }
      if (typeof emit === 'function') {
        emit('session:statusChanged', { sessionId, status: 'error' });
      }
    }
  };

  if (!db || !settingsService) {
    throw new Error('createSessionsService requires db and settingsService');
  }

  const api = {
    list() {
      const result = db.exec('SELECT * FROM sessions ORDER BY created_at DESC');
      return rowsFromExec(result).map(mapSession);
    },

    getById(sessionId) {
      const result = db.exec('SELECT * FROM sessions WHERE id = ? LIMIT 1', [sessionId]);
      const row = rowFromExec(result);
      return row ? mapSession(row) : null;
    },

    create(payload) {
      const name = payload?.name?.trim();
      const audioMode = payload?.audioMode;
      const micDeviceId = payload?.micDeviceId || null;
      const micDeviceLabel = payload?.micDeviceLabel || null;
      const systemSourceId = payload?.systemSourceId || null;
      const systemSourceLabel = payload?.systemSourceLabel || null;
      const summaryContext = payload?.summaryContext ? String(payload.summaryContext).trim().slice(0, 2000) : null;
      const indexToChat = payload?.indexToChat ? 1 : 0;

      if (!name || name.length < 3 || name.length > 120) {
        throw new Error('El nombre de sesion debe tener entre 3 y 120 caracteres');
      }

      if (!VALID_AUDIO_MODES.has(audioMode)) {
        throw new Error('audioMode invalido');
      }

      const settings = settingsService.get();
      if (!settings) {
        throw new Error('No existe configuracion guardada');
      }

      const startedAt = nowIso();
      const sessionId = crypto.randomUUID();
      const sessionFolder = formatSessionDirName(name, startedAt);
      const sessionDir = path.join(settings.outputDir, sessionFolder);

      fs.mkdirSync(sessionDir, { recursive: true });

      db.run(
        `INSERT INTO sessions (
          id, name, audio_mode, status, provider_used, started_at,
          mic_device_id, mic_device_label, system_source_id, system_source_label,
          summary_context, ingestion_mode, source_path, source_type,
          ended_at, duration_seconds, session_dir, audio_path,
          transcript_path, summary_path, metadata_path,
          error_code, error_message, created_at, updated_at, index_to_chat
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          sessionId,
          name,
          audioMode,
          'created',
          settings.transcriptionProvider,
          startedAt,
          micDeviceId,
          micDeviceLabel,
          systemSourceId,
          systemSourceLabel,
          summaryContext,
          'live_capture',
          null,
          'audio',
          null,
          null,
          sessionDir,
          null,
          null,
          null,
          null,
          null,
          null,
          startedAt,
          startedAt,
          indexToChat,
        ]
      );

      if (typeof persist === 'function') {
        persist();
      }

      return this.getById(sessionId);
    },

    createFromResource(payload) {
      const name = payload?.name?.trim();
      const resourcePath = payload?.resourcePath;
      const summaryContext = payload?.summaryContext ? String(payload.summaryContext).trim().slice(0, 2000) : null;
      const indexToChat = payload?.indexToChat ? 1 : 0;

      if (!name || name.length < 3 || name.length > 120) {
        throw new Error('El nombre de sesion debe tener entre 3 y 120 caracteres');
      }
      if (!resourcePath || !fs.existsSync(resourcePath)) {
        throw new Error('Archivo no encontrado para cargar recurso');
      }

      const sourceType = detectSourceType(resourcePath);
      if (!sourceType) {
        throw new Error('Formato no soportado. Usa audio o video compatible.');
      }

      const settings = settingsService.get();
      if (!settings) {
        throw new Error('No existe configuracion guardada');
      }

      const startedAt = nowIso();
      const sessionId = crypto.randomUUID();
      const sessionFolder = formatSessionDirName(name, startedAt);
      const sessionDir = path.join(settings.outputDir, sessionFolder);
      fs.mkdirSync(sessionDir, { recursive: true });

      const sourceExt = path.extname(resourcePath).toLowerCase() || '.bin';
      const copiedSourcePath = path.join(sessionDir, `source_original${sourceExt}`);
      fs.copyFileSync(resourcePath, copiedSourcePath);

      db.run(
        `INSERT INTO sessions (
          id, name, audio_mode, status, provider_used, started_at,
          mic_device_id, mic_device_label, system_source_id, system_source_label,
          summary_context, ingestion_mode, source_path, source_type,
          ended_at, duration_seconds, session_dir, audio_path,
          transcript_path, summary_path, metadata_path,
          error_code, error_message, created_at, updated_at, index_to_chat
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          sessionId,
          name,
          sourceType,
          'processing',
          settings.transcriptionProvider,
          startedAt,
          null,
          null,
          null,
          null,
          summaryContext,
          'uploaded_resource',
          copiedSourcePath,
          sourceType,
          null,
          null,
          sessionDir,
          copiedSourcePath,
          null,
          null,
          null,
          null,
          null,
          startedAt,
          startedAt,
          indexToChat,
        ]
      );

      if (typeof persist === 'function') {
        persist();
      }
      if (typeof emit === 'function') {
        emit('session:statusChanged', { sessionId, status: 'processing' });
      }

      setTimeout(() => {
        runProcessingForSession(sessionId);
      }, 50);

      return this.getById(sessionId);
    },

    startRecording(sessionId) {
      const session = this.getById(sessionId);
      if (!session) {
        throw new Error('Sesion no encontrada');
      }

      if (session.status === 'recording') {
        return session;
      }
      if (session.status === 'paused') {
        return this.resumeRecording(sessionId);
      }

      const now = nowIso();
      db.run('UPDATE sessions SET status = ?, updated_at = ? WHERE id = ?', ['recording', now, sessionId]);

      activeRecordings.set(sessionId, {
        startedAtMs: new Date(session.startedAt).getTime(),
        pausedDurationMs: 0,
        pauseStartedAtMs: null,
        tickInterval: null,
      });
      startTickInterval(sessionId);

      if (typeof persist === 'function') {
        persist();
      }

      const updated = this.getById(sessionId);
      if (typeof emit === 'function') {
        emit('session:statusChanged', { sessionId, status: updated.status });
      }
      return updated;
    },

    pauseRecording(sessionId) {
      const session = this.getById(sessionId);
      if (!session) {
        throw new Error('Sesion no encontrada');
      }
      if (session.status !== 'recording') {
        throw new Error('Solo se puede pausar una sesion en grabacion');
      }

      const state = activeRecordings.get(sessionId);
      if (state && !state.pauseStartedAtMs) {
        state.pauseStartedAtMs = Date.now();
      }

      const now = nowIso();
      db.run('UPDATE sessions SET status = ?, updated_at = ? WHERE id = ?', ['paused', now, sessionId]);
      if (typeof persist === 'function') {
        persist();
      }
      if (typeof emit === 'function') {
        emit('session:statusChanged', { sessionId, status: 'paused' });
      }
      return this.getById(sessionId);
    },

    resumeRecording(sessionId) {
      const session = this.getById(sessionId);
      if (!session) {
        throw new Error('Sesion no encontrada');
      }
      if (session.status !== 'paused') {
        throw new Error('Solo se puede reanudar una sesion pausada');
      }

      const state = activeRecordings.get(sessionId);
      if (state?.pauseStartedAtMs) {
        state.pausedDurationMs += Date.now() - state.pauseStartedAtMs;
        state.pauseStartedAtMs = null;
      }

      const now = nowIso();
      db.run('UPDATE sessions SET status = ?, updated_at = ? WHERE id = ?', ['recording', now, sessionId]);
      if (typeof persist === 'function') {
        persist();
      }
      if (typeof emit === 'function') {
        emit('session:statusChanged', { sessionId, status: 'recording' });
      }
      return this.getById(sessionId);
    },

    stopRecording(sessionId) {
      const session = this.getById(sessionId);
      if (!session) {
        throw new Error('Sesion no encontrada');
      }

      if (session.status !== 'recording' && session.status !== 'paused') {
        throw new Error('La sesion no esta en grabacion o pausa');
      }

      const active = activeRecordings.get(sessionId);
      if (active?.pauseStartedAtMs) {
        active.pausedDurationMs += Date.now() - active.pauseStartedAtMs;
        active.pauseStartedAtMs = null;
      }
      stopTickInterval(sessionId);
      activeRecordings.delete(sessionId);

      const endedAt = nowIso();
      const durationSeconds = Math.max(1, getElapsedSeconds(active));

      db.run(
        'UPDATE sessions SET status = ?, ended_at = ?, duration_seconds = ?, updated_at = ? WHERE id = ?',
        ['processing', endedAt, durationSeconds, endedAt, sessionId]
      );

      if (typeof persist === 'function') {
        persist();
      }

      if (typeof emit === 'function') {
        emit('session:statusChanged', { sessionId, status: 'processing' });
      }

      setTimeout(() => {
        runProcessingForSession(sessionId);
      }, 1500);

      return this.getById(sessionId);
    },

    retryProcessing(sessionId) {
      const session = this.getById(sessionId);
      if (!session) {
        throw new Error('Sesion no encontrada');
      }
      if (!session.audioPath) {
        throw new Error('La sesion no tiene audio guardado para reprocesar');
      }

      const now = nowIso();
      db.run('UPDATE sessions SET status = ?, error_message = ?, updated_at = ? WHERE id = ?', [
        'processing',
        null,
        now,
        sessionId,
      ]);
      if (typeof persist === 'function') {
        persist();
      }
      if (typeof emit === 'function') {
        emit('session:statusChanged', { sessionId, status: 'processing' });
      }

      runProcessingForSession(sessionId);
      return this.getById(sessionId);
    },

    deleteSession(sessionId) {
      const session = this.getById(sessionId);
      if (!session) {
        throw new Error('Sesion no encontrada');
      }

      if (session.status === 'recording' || session.status === 'paused') {
        throw new Error('No se puede eliminar una sesion activa. Usa cancelar sesion.');
      }

      processingRuns.delete(sessionId);
      if (processManager?.cancelSession) {
        processManager.cancelSession(sessionId, 'La sesion fue eliminada.');
      }

      const active = activeRecordings.get(sessionId);
      if (active?.tickInterval) {
        clearInterval(active.tickInterval);
      }
      activeRecordings.delete(sessionId);

      if (session.sessionDir && fs.existsSync(session.sessionDir)) {
        fs.rmSync(session.sessionDir, { recursive: true, force: true });
      }

      db.run('DELETE FROM sessions WHERE id = ?', [sessionId]);

      if (typeof persist === 'function') {
        persist();
      }

      if (ragService) {
        ragService.deleteSessionVectors(sessionId).catch(() => {});
      }

      if (typeof emit === 'function') {
        emit('session:statusChanged', { sessionId, status: 'deleted' });
      }

      return { ok: true };
    },

    cancelSession(sessionId) {
      const session = this.getById(sessionId);
      if (!session) {
        throw new Error('Sesion no encontrada');
      }

      stopTickInterval(sessionId);
      activeRecordings.delete(sessionId);
      processingRuns.delete(sessionId);
      if (processManager?.cancelSession) {
        processManager.cancelSession(sessionId, 'La sesion fue cancelada.');
      }

      if (session.sessionDir && fs.existsSync(session.sessionDir)) {
        fs.rmSync(session.sessionDir, { recursive: true, force: true });
      }

      db.run('DELETE FROM sessions WHERE id = ?', [sessionId]);

      if (typeof persist === 'function') {
        persist();
      }
      if (typeof emit === 'function') {
        emit('session:statusChanged', { sessionId, status: 'cancelled' });
      }

      return { ok: true };
    },

    // La grabacion se escribe en disco a medida que llega (fragmentos de ~1 s del MediaRecorder),
    // en vez de mantenerla entera en memoria hasta el final: si la app se cierra o se cuelga a mitad
    // de una reunion, el audio grabado hasta ese momento queda en disco y se puede reprocesar.
    appendAudioChunk(sessionId, payload) {
      const session = this.getById(sessionId);
      if (!session) {
        throw new Error('Sesion no encontrada');
      }
      if (!RECORDING_STATUSES.has(session.status)) {
        throw new Error('La sesion no esta grabando');
      }

      const data = payload?.data;
      if (!data || !data.byteLength) {
        return { ok: true };
      }

      const audioPath = recordingAudioPath(session.sessionDir, payload?.mimeType);
      fs.appendFileSync(audioPath, Buffer.from(data.buffer, data.byteOffset, data.byteLength));
      return { ok: true };
    },

    finalizeAudio(sessionId, payload) {
      const session = this.getById(sessionId);
      if (!session) {
        throw new Error('Sesion no encontrada');
      }

      const expectedPath = recordingAudioPath(session.sessionDir, payload?.mimeType);
      const hasExpected = fs.existsSync(expectedPath) && fs.statSync(expectedPath).size > 0;
      const audioPath = hasExpected ? expectedPath : findRecordedAudio(session.sessionDir);
      if (!audioPath) {
        throw new Error('No se capturo audio');
      }

      const now = nowIso();
      db.run('UPDATE sessions SET audio_path = ?, updated_at = ? WHERE id = ?', [audioPath, now, sessionId]);

      if (typeof persist === 'function') {
        persist();
      }

      return this.getById(sessionId);
    },

    // Al arrancar no puede haber nada grabando ni procesando: cualquier sesion en esos estados quedo
    // asi porque la app se cerro o se cayo. Se pasan a 'error' (con el audio ya grabado, si lo hay)
    // para que el usuario pueda reintentar el procesamiento en vez de verlas colgadas para siempre.
    recoverInterruptedSessions() {
      const result = db.exec(
        "SELECT * FROM sessions WHERE status IN ('created', 'recording', 'paused', 'processing') OR embeddings_status = 'indexing'"
      );
      const rows = rowsFromExec(result);
      if (!rows.length) {
        return 0;
      }

      const now = nowIso();
      rows.forEach((row) => {
        if (row.embeddings_status === 'indexing') {
          db.run('UPDATE sessions SET embeddings_status = ?, embeddings_error = ? WHERE id = ?', [
            'error',
            'La indexacion se interrumpio al cerrar la app. Vuelve a indexar la sesion.',
            row.id,
          ]);
        }

        if (row.status === 'processing') {
          db.run('UPDATE sessions SET status = ?, error_message = ?, updated_at = ? WHERE id = ?', [
            'error',
            'El procesamiento se interrumpio porque la app se cerro. Reintenta el procesamiento.',
            now,
            row.id,
          ]);
          return;
        }

        if (!RECORDING_STATUSES.has(row.status)) {
          return;
        }

        const audioPath = findRecordedAudio(row.session_dir);
        const message = audioPath
          ? 'La grabacion se interrumpio porque la app se cerro. Se conservo el audio grabado hasta ese momento; reintenta el procesamiento para obtener la transcripcion y el resumen.'
          : 'La grabacion se interrumpio porque la app se cerro y no se alcanzo a guardar audio.';
        db.run(
          'UPDATE sessions SET status = ?, audio_path = ?, ended_at = COALESCE(ended_at, ?), error_message = ?, updated_at = ? WHERE id = ?',
          ['error', audioPath, row.updated_at || now, message, now, row.id]
        );
      });

      if (typeof persist === 'function') {
        persist();
      }
      return rows.length;
    },

    hasActiveWork() {
      const result = db.exec(
        "SELECT status FROM sessions WHERE status IN ('recording', 'paused', 'processing')"
      );
      const statuses = rowsFromExec(result).map((row) => row.status);
      return {
        recording: statuses.some((status) => status === 'recording' || status === 'paused'),
        processing: statuses.includes('processing'),
      };
    },
  };

  return api;
}

module.exports = {
  createSessionsService,
};
