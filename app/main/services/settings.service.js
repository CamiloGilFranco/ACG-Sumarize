const fs = require('fs');
const path = require('path');

// python/main.py (run_postprocess) solo implementa OpenAI para transcripcion y resumen.
const PIPELINE_PROVIDERS = new Set(['openai']);
const EMBEDDINGS_PROVIDERS = new Set(['openai', 'ollama', 'custom']);
const CHAT_PROVIDERS = new Set(['openai', 'anthropic', 'ollama', 'custom']);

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

  if (!payload.outputDir || typeof payload.outputDir !== 'string') {
    throw new Error('outputDir is required');
  }

  if (!payload.language || typeof payload.language !== 'string') {
    throw new Error('language is required');
  }

  if (!PIPELINE_PROVIDERS.has(payload.transcriptionProvider)) {
    throw new Error('Proveedor de transcripcion no soportado. Por ahora solo OpenAI.');
  }
  if (!payload.transcriptionModel || typeof payload.transcriptionModel !== 'string') {
    throw new Error('transcriptionModel is required');
  }
  if (payload.transcriptionProvider === 'custom' && !payload.transcriptionBaseUrl) {
    throw new Error('transcriptionBaseUrl es requerida para proveedor custom de transcripcion');
  }

  if (!PIPELINE_PROVIDERS.has(payload.summaryProvider)) {
    throw new Error('Proveedor de resumen no soportado. Por ahora solo OpenAI.');
  }
  if (!payload.summaryModel || typeof payload.summaryModel !== 'string') {
    throw new Error('summaryModel is required');
  }
  if (payload.summaryProvider === 'custom' && !payload.summaryBaseUrl) {
    throw new Error('summaryBaseUrl es requerida para proveedor custom de resumen');
  }

  const embeddingsModel = payload.embeddingsModel ? String(payload.embeddingsModel).trim() : '';
  if (embeddingsModel) {
    if (!EMBEDDINGS_PROVIDERS.has(payload.embeddingsProvider)) {
      throw new Error('embeddingsProvider invalido');
    }
    if (payload.embeddingsProvider === 'custom' && !payload.embeddingsBaseUrl) {
      throw new Error('embeddingsBaseUrl es requerida para proveedor custom de embeddings');
    }
  }

  const chatProvider = payload.chatProvider || 'openai';
  if (!CHAT_PROVIDERS.has(chatProvider)) {
    throw new Error('chatProvider invalido');
  }
  if (chatProvider === 'custom' && !payload.chatBaseUrl) {
    throw new Error('chatBaseUrl es requerida para proveedor custom de chat');
  }
}

function ensureWritableDirectory(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
  fs.accessSync(dirPath, fs.constants.W_OK);
}

function mapRow(row, keyStorage) {
  if (!row) {
    return null;
  }

  return {
    id: row.id,
    outputDir: row.output_dir,
    language: row.language,
    transcriptionProvider: row.transcription_provider,
    transcriptionBaseUrl: row.transcription_base_url,
    transcriptionModel: row.transcription_model,
    hasTranscriptionApiKey: keyStorage ? Boolean(keyStorage.get(`transcription:${row.transcription_provider}`)) : false,
    summaryProvider: row.summary_provider,
    summaryBaseUrl: row.summary_base_url,
    summaryModel: row.summary_model,
    hasSummaryApiKey: keyStorage ? Boolean(keyStorage.get(`summary:${row.summary_provider}`)) : false,
    embeddingsProvider: row.embeddings_provider,
    embeddingsBaseUrl: row.embeddings_base_url,
    embeddingsModel: row.embeddings_model,
    hasEmbeddingsApiKey: keyStorage ? Boolean(keyStorage.get(`embeddings:${row.embeddings_provider}`)) : false,
    chatProvider: row.chat_provider,
    chatBaseUrl: row.chat_base_url,
    chatModel: row.chat_model,
    hasChatApiKey: keyStorage ? Boolean(keyStorage.get(`chat:${row.chat_provider}`)) : false,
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
    outputDir: row.output_dir,
    language: row.language,
    transcriptionProvider: row.transcription_provider,
    transcriptionBaseUrl: row.transcription_base_url,
    transcriptionModel: row.transcription_model,
    transcriptionApiKey: '',
    summaryProvider: row.summary_provider,
    summaryBaseUrl: row.summary_base_url,
    summaryModel: row.summary_model,
    summaryApiKey: '',
    embeddingsProvider: row.embeddings_provider,
    embeddingsBaseUrl: row.embeddings_base_url,
    embeddingsModel: row.embeddings_model,
    embeddingsApiKey: '',
    chatProvider: row.chat_provider,
    chatBaseUrl: row.chat_base_url,
    chatModel: row.chat_model,
    chatApiKey: '',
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

function requireApiKeyIfCloud(provider, incomingKey, keyPrefix, keyStorage, label) {
  if (provider !== 'openai' && provider !== 'anthropic') {
    return;
  }
  const hasIncoming = Boolean(incomingKey && incomingKey.trim());
  const hasStored = keyStorage ? Boolean(keyStorage.get(`${keyPrefix}:${provider}`)) : false;
  if (!hasIncoming && !hasStored) {
    throw new Error(`${label} es requerida para el proveedor seleccionado`);
  }
}

function createSettingsService(options) {
  const db = options?.db;
  const defaultOutputDir = options?.defaultOutputDir;
  const persist = options?.persist;
  const keyStorage = options?.keyStorage;
  const emit = options?.emit;

  if (!db) {
    throw new Error('Database is required');
  }

  return {
    get() {
      return mapRow(selectLatestSettings(db), keyStorage);
    },

    getForProcessing() {
      const settings = mapRowWithSecrets(selectLatestSettings(db));
      if (!settings) {
        return null;
      }

      if (keyStorage) {
        settings.transcriptionApiKey = keyStorage.get(`transcription:${settings.transcriptionProvider}`) || '';
        settings.summaryApiKey = keyStorage.get(`summary:${settings.summaryProvider}`) || '';
        if (settings.embeddingsProvider) {
          settings.embeddingsApiKey = keyStorage.get(`embeddings:${settings.embeddingsProvider}`) || '';
        }
        if (settings.chatProvider) {
          settings.chatApiKey = keyStorage.get(`chat:${settings.chatProvider}`) || '';
        }
      }

      return settings;
    },

    getDefaults() {
      return {
        outputDir: defaultOutputDir,
        language: 'es',
        transcriptionProvider: 'openai',
        transcriptionBaseUrl: '',
        transcriptionModel: 'whisper-1',
        summaryProvider: 'openai',
        summaryBaseUrl: '',
        summaryModel: 'gpt-4o-mini',
        embeddingsProvider: 'openai',
        embeddingsBaseUrl: '',
        embeddingsModel: '',
        chatProvider: 'openai',
        chatBaseUrl: '',
        chatModel: 'gpt-4o-mini',
      };
    },

    save(payload) {
      validateSettingsPayload(payload);
      const outputDir = normalizeOutputDir(payload.outputDir);
      ensureWritableDirectory(outputDir);

      const existing = selectLatestSettings(db);
      const now = nowIso();

      requireApiKeyIfCloud(payload.transcriptionProvider, payload.transcriptionApiKey, 'transcription', keyStorage, 'transcriptionApiKey');
      requireApiKeyIfCloud(payload.summaryProvider, payload.summaryApiKey, 'summary', keyStorage, 'summaryApiKey');

      const embeddingsModel = payload.embeddingsModel ? String(payload.embeddingsModel).trim() : '';
      const embeddingsProvider = embeddingsModel ? payload.embeddingsProvider || 'openai' : payload.embeddingsProvider || null;
      const embeddingsBaseUrl = payload.embeddingsBaseUrl ? String(payload.embeddingsBaseUrl).trim() : null;

      if (embeddingsModel && embeddingsProvider === 'openai') {
        requireApiKeyIfCloud('openai', payload.embeddingsApiKey, 'embeddings', keyStorage, 'embeddingsApiKey');
      }

      const chatProvider = payload.chatProvider || 'openai';
      const chatModel = payload.chatModel ? String(payload.chatModel).trim() : 'gpt-4o-mini';
      const chatBaseUrl = payload.chatBaseUrl ? String(payload.chatBaseUrl).trim() : null;
      requireApiKeyIfCloud(chatProvider, payload.chatApiKey, 'chat', keyStorage, 'chatApiKey');

      const transcriptionBaseUrl = payload.transcriptionBaseUrl ? String(payload.transcriptionBaseUrl).trim() : null;
      const summaryBaseUrl = payload.summaryBaseUrl ? String(payload.summaryBaseUrl).trim() : null;

      const previousEmbeddingsModel = existing?.embeddings_model || '';
      const previousEmbeddingsProvider = existing?.embeddings_provider || '';

      if (existing) {
        db.run(
          `UPDATE settings
           SET output_dir = ?, language = ?,
               transcription_provider = ?, transcription_base_url = ?, transcription_model = ?,
               summary_provider = ?, summary_base_url = ?, summary_model = ?,
               embeddings_provider = ?, embeddings_base_url = ?, embeddings_model = ?,
               chat_provider = ?, chat_base_url = ?, chat_model = ?, updated_at = ?
            WHERE id = ?`,
          [
            outputDir,
            payload.language,
            payload.transcriptionProvider,
            transcriptionBaseUrl,
            payload.transcriptionModel,
            payload.summaryProvider,
            summaryBaseUrl,
            payload.summaryModel,
            embeddingsProvider,
            embeddingsBaseUrl,
            embeddingsModel || null,
            chatProvider,
            chatBaseUrl,
            chatModel,
            now,
            existing.id,
          ]
        );
      } else {
        db.run(
          `INSERT INTO settings (
             provider, api_key, output_dir, language,
             transcription_provider, transcription_base_url, transcription_model,
             summary_provider, summary_base_url, summary_model,
             embeddings_provider, embeddings_base_url, embeddings_model,
             chat_provider, chat_base_url, chat_model, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            payload.transcriptionProvider,
            null,
            outputDir,
            payload.language,
            payload.transcriptionProvider,
            transcriptionBaseUrl,
            payload.transcriptionModel,
            payload.summaryProvider,
            summaryBaseUrl,
            payload.summaryModel,
            embeddingsProvider,
            embeddingsBaseUrl,
            embeddingsModel || null,
            chatProvider,
            chatBaseUrl,
            chatModel,
            now,
            now,
          ]
        );
      }

      if (keyStorage && typeof payload.transcriptionApiKey === 'string' && payload.transcriptionApiKey.trim()) {
        keyStorage.set(`transcription:${payload.transcriptionProvider}`, payload.transcriptionApiKey.trim());
      }
      if (keyStorage && typeof payload.summaryApiKey === 'string' && payload.summaryApiKey.trim()) {
        keyStorage.set(`summary:${payload.summaryProvider}`, payload.summaryApiKey.trim());
      }
      if (keyStorage && embeddingsProvider && typeof payload.embeddingsApiKey === 'string' && payload.embeddingsApiKey.trim()) {
        keyStorage.set(`embeddings:${embeddingsProvider}`, payload.embeddingsApiKey.trim());
      }
      if (keyStorage && typeof payload.chatApiKey === 'string' && payload.chatApiKey.trim()) {
        keyStorage.set(`chat:${chatProvider}`, payload.chatApiKey.trim());
      }

      if (typeof persist === 'function') {
        persist();
      }

      if (embeddingsModel !== previousEmbeddingsModel || (embeddingsProvider || '') !== previousEmbeddingsProvider) {
        db.run(
          `UPDATE sessions SET embeddings_status = 'stale'
           WHERE embeddings_status = 'ready'
             AND (COALESCE(embeddings_model_used,'') != ? OR COALESCE(embeddings_provider_used,'') != ?)`,
          [embeddingsModel, embeddingsProvider || '']
        );
        if (typeof persist === 'function') {
          persist();
        }
        if (typeof emit === 'function') {
          emit('settings:embeddingsModelChanged', {});
        }
      }

      return this.get();
    },

    testProvider(payload) {
      validateSettingsPayload(payload);
      return {
        ok: true,
        message: 'Configuracion validada localmente',
      };
    },
  };
}

module.exports = {
  createSettingsService,
  validateSettingsPayload,
};
