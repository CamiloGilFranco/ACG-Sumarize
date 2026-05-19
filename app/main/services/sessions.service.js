const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const VALID_AUDIO_MODES = new Set(['mic', 'system', 'both']);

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
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function createSessionsService(options) {
  const db = options?.db;
  const settingsService = options?.settingsService;
  const processManager = options?.processManager;
  const persist = options?.persist;
  const emit = options?.emit;
  const activeRecordings = new Map();

  const runProcessingForSession = async (sessionId) => {
    const current = (api.getById && api.getById(sessionId)) || null;
    if (!current || current.status !== 'processing') {
      return;
    }

    try {
      let output;
      if (processManager) {
        const settings = settingsService.getForProcessing();
        output = await processManager.runPostProcessing({
          sessionDir: current.sessionDir,
          sessionName: current.name,
          provider: current.providerUsed,
          audioPath: current.audioPath,
          apiKey: settings?.apiKey || '',
          language: settings?.language || 'es',
          transcriptionModel: settings?.transcriptionModel || 'whisper-1',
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

      const updateAt = nowIso();
      db.run(
        'UPDATE sessions SET status = ?, transcript_path = ?, summary_path = ?, metadata_path = ?, error_message = ?, updated_at = ? WHERE id = ?',
        ['completed', output.transcriptPath, output.summaryPath, output.metadataPath, null, updateAt, sessionId]
      );

      if (typeof persist === 'function') {
        persist();
      }

      if (typeof emit === 'function') {
        emit('session:statusChanged', { sessionId, status: 'completed' });
        emit('processing:completed', { sessionId });
      }
    } catch (error) {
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
          ended_at, duration_seconds, session_dir, audio_path,
          transcript_path, summary_path, metadata_path,
          error_code, error_message, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          sessionId,
          name,
          audioMode,
          'created',
          settings.provider,
          startedAt,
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
        ]
      );

      if (typeof persist === 'function') {
        persist();
      }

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

      const now = nowIso();
      db.run('UPDATE sessions SET status = ?, updated_at = ? WHERE id = ?', ['recording', now, sessionId]);

      const tickInterval = setInterval(() => {
        const current = this.getById(sessionId);
        if (!current || current.status !== 'recording') {
          clearInterval(tickInterval);
          return;
        }

        const elapsed = Math.max(
          0,
          Math.floor((Date.now() - new Date(current.startedAt).getTime()) / 1000)
        );

        if (typeof emit === 'function') {
          emit('session:recordingTick', { sessionId, elapsedSeconds: elapsed });
        }
      }, 1000);

      activeRecordings.set(sessionId, { startedAt: now, tickInterval });

      if (typeof persist === 'function') {
        persist();
      }

      const updated = this.getById(sessionId);
      if (typeof emit === 'function') {
        emit('session:statusChanged', { sessionId, status: updated.status });
      }
      return updated;
    },

    stopRecording(sessionId) {
      const session = this.getById(sessionId);
      if (!session) {
        throw new Error('Sesion no encontrada');
      }

      if (session.status !== 'recording') {
        throw new Error('La sesion no esta en grabacion');
      }

      const active = activeRecordings.get(sessionId);
      if (active?.tickInterval) {
        clearInterval(active.tickInterval);
      }
      activeRecordings.delete(sessionId);

      const endedAt = nowIso();
      const durationSeconds = Math.max(
        1,
        Math.floor((Date.now() - new Date(session.startedAt).getTime()) / 1000)
      );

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

      if (session.status === 'recording') {
        throw new Error('No se puede eliminar una sesion en grabacion activa');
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

      if (typeof emit === 'function') {
        emit('session:statusChanged', { sessionId, status: 'deleted' });
      }

      return { ok: true };
    },

    saveAudio(sessionId, payload) {
      const session = this.getById(sessionId);
      if (!session) {
        throw new Error('Sesion no encontrada');
      }

      const base64 = payload?.base64;
      const mimeType = payload?.mimeType || 'audio/webm';

      if (!base64 || typeof base64 !== 'string') {
        throw new Error('Audio invalido');
      }

      const extension = mimeType.includes('ogg') ? 'ogg' : 'webm';
      const audioPath = path.join(session.sessionDir, `audio.${extension}`);
      const buffer = Buffer.from(base64, 'base64');
      fs.writeFileSync(audioPath, buffer);

      const now = nowIso();
      db.run('UPDATE sessions SET audio_path = ?, updated_at = ? WHERE id = ?', [audioPath, now, sessionId]);

      if (typeof persist === 'function') {
        persist();
      }

      return this.getById(sessionId);
    },
  };

  return api;
}

module.exports = {
  createSessionsService,
};
