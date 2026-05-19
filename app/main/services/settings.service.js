const fs = require('fs');
const path = require('path');

const PROVIDERS = new Set(['openai', 'anthropic', 'ollama', 'custom']);

function nowIso() {
  return new Date().toISOString();
}

function normalizeOutputDir(outputDir) {
  return path.resolve(outputDir);
}

function validateSettingsPayload(payload) {
  if (!payload || typeof payload !== 'object') {
    throw new Error('Invalid payload');
  }

  if (!PROVIDERS.has(payload.provider)) {
    throw new Error('Invalid provider');
  }

  if (!payload.outputDir || typeof payload.outputDir !== 'string') {
    throw new Error('outputDir is required');
  }

  if (!payload.language || typeof payload.language !== 'string') {
    throw new Error('language is required');
  }

  if (!payload.transcriptionModel || typeof payload.transcriptionModel !== 'string') {
    throw new Error('transcriptionModel is required');
  }

  if (!payload.summaryModel || typeof payload.summaryModel !== 'string') {
    throw new Error('summaryModel is required');
  }

  if (payload.apiKey && typeof payload.apiKey !== 'string') {
    throw new Error('apiKey invalida');
  }
}

function ensureWritableDirectory(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
  fs.accessSync(dirPath, fs.constants.W_OK);
}

function mapRow(row) {
  if (!row) {
    return null;
  }

  return {
    id: row.id,
    provider: row.provider,
    outputDir: row.output_dir,
    language: row.language,
    transcriptionModel: row.transcription_model,
    summaryModel: row.summary_model,
    hasApiKey: Boolean(row.api_key),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapRowWithSecrets(row) {
  if (!row) {
    return null;
  }

  return {
    id: row.id,
    provider: row.provider,
    apiKey: row.api_key || '',
    outputDir: row.output_dir,
    language: row.language,
    transcriptionModel: row.transcription_model,
    summaryModel: row.summary_model,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function selectLatestSettings(db) {
  const result = db.exec('SELECT * FROM settings ORDER BY id DESC LIMIT 1');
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

function createSettingsService(options) {
  const db = options?.db;
  const defaultOutputDir = options?.defaultOutputDir;
  const persist = options?.persist;
  const keyStorage = options?.keyStorage;

  if (!db) {
    throw new Error('Database is required');
  }

  return {
    get() {
      const settings = mapRow(selectLatestSettings(db));
      if (!settings) {
        return null;
      }

      if (keyStorage) {
        settings.hasApiKey = Boolean(keyStorage.get(`provider:${settings.provider}`));
      }

      return settings;
    },

    getForProcessing() {
      const settings = mapRowWithSecrets(selectLatestSettings(db));
      if (!settings) {
        return null;
      }

      if (keyStorage) {
        const secureApiKey = keyStorage.get(`provider:${settings.provider}`);
        if (secureApiKey) {
          settings.apiKey = secureApiKey;
        }
      }

      return settings;
    },

    getDefaults() {
      return {
        provider: 'openai',
        outputDir: defaultOutputDir,
        language: 'es',
        transcriptionModel: 'whisper-1',
        summaryModel: 'gpt-4o-mini',
      };
    },

    save(payload) {
      validateSettingsPayload(payload);
      const outputDir = normalizeOutputDir(payload.outputDir);
      ensureWritableDirectory(outputDir);

      const existing = selectLatestSettings(db);
      const now = nowIso();

      if (payload.provider !== 'ollama' && payload.provider !== 'custom') {
        const hasIncomingKey = Boolean(payload.apiKey && payload.apiKey.trim());
        const hasStoredKey = keyStorage
          ? Boolean(keyStorage.get(`provider:${payload.provider}`))
          : Boolean(existing?.api_key);

        if (!hasIncomingKey && !hasStoredKey) {
          throw new Error('apiKey es requerida para proveedores cloud');
        }
      }

      if (existing) {
        db.run(
          `UPDATE settings
           SET provider = ?, api_key = ?, output_dir = ?, language = ?, transcription_model = ?, summary_model = ?, updated_at = ?
            WHERE id = ?`,
          [
          payload.provider,
          null,
          outputDir,
          payload.language,
          payload.transcriptionModel,
          payload.summaryModel,
          now,
          existing.id,
          ]
        );
      } else {
        db.run(
          `INSERT INTO settings (
             provider, api_key, output_dir, language, transcription_model, summary_model, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [
          payload.provider,
          null,
          outputDir,
          payload.language,
          payload.transcriptionModel,
          payload.summaryModel,
          now,
          now,
          ]
        );
      }

      if (keyStorage && typeof payload.apiKey === 'string' && payload.apiKey.trim()) {
        keyStorage.set(`provider:${payload.provider}`, payload.apiKey.trim());
      }

      if (typeof persist === 'function') {
        persist();
      }

      return this.get();
    },

    testProvider(payload) {
      validateSettingsPayload(payload);
      return {
        ok: true,
        message: `Provider ${payload.provider} validado localmente`,
      };
    },
  };
}

module.exports = {
  createSettingsService,
};
