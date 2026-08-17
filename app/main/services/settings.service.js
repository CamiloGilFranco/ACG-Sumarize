const fs = require('fs');
const path = require('path');

const PROVIDERS = new Set(['openai', 'anthropic', 'ollama', 'custom']);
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
    provider: row.provider,
    outputDir: row.output_dir,
    language: row.language,
    transcriptionModel: row.transcription_model,
    summaryModel: row.summary_model,
    hasApiKey: Boolean(row.api_key),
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
    provider: row.provider,
    apiKey: row.api_key || '',
    outputDir: row.output_dir,
    language: row.language,
    transcriptionModel: row.transcription_model,
    summaryModel: row.summary_model,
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
      const settings = mapRow(selectLatestSettings(db), keyStorage);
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
        provider: 'openai',
        outputDir: defaultOutputDir,
        language: 'es',
        transcriptionModel: 'whisper-1',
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

      if (payload.provider !== 'ollama' && payload.provider !== 'custom') {
        const hasIncomingKey = Boolean(payload.apiKey && payload.apiKey.trim());
        const hasStoredKey = keyStorage
          ? Boolean(keyStorage.get(`provider:${payload.provider}`))
          : Boolean(existing?.api_key);

        if (!hasIncomingKey && !hasStoredKey) {
          throw new Error('apiKey es requerida para proveedores cloud');
        }
      }

      const embeddingsModel = payload.embeddingsModel ? String(payload.embeddingsModel).trim() : '';
      const embeddingsProvider = embeddingsModel ? payload.embeddingsProvider || 'openai' : payload.embeddingsProvider || null;
      const embeddingsBaseUrl = payload.embeddingsBaseUrl ? String(payload.embeddingsBaseUrl).trim() : null;

      if (embeddingsModel && embeddingsProvider === 'openai') {
        const hasIncomingKey = Boolean(payload.embeddingsApiKey && payload.embeddingsApiKey.trim());
        const hasStoredKey = keyStorage ? Boolean(keyStorage.get(`embeddings:${embeddingsProvider}`)) : false;
        if (!hasIncomingKey && !hasStoredKey) {
          throw new Error('embeddingsApiKey es requerida para proveedor openai de embeddings');
        }
      }

      const chatProvider = payload.chatProvider || 'openai';
      const chatModel = payload.chatModel ? String(payload.chatModel).trim() : 'gpt-4o-mini';
      const chatBaseUrl = payload.chatBaseUrl ? String(payload.chatBaseUrl).trim() : null;

      if (chatProvider === 'openai' || chatProvider === 'anthropic') {
        const hasIncomingKey = Boolean(payload.chatApiKey && payload.chatApiKey.trim());
        const hasStoredKey = keyStorage ? Boolean(keyStorage.get(`chat:${chatProvider}`)) : false;
        if (!hasIncomingKey && !hasStoredKey) {
          throw new Error('chatApiKey es requerida para el proveedor de chat seleccionado');
        }
      }

      const previousEmbeddingsModel = existing?.embeddings_model || '';
      const previousEmbeddingsProvider = existing?.embeddings_provider || '';

      if (existing) {
        db.run(
          `UPDATE settings
           SET provider = ?, api_key = ?, output_dir = ?, language = ?, transcription_model = ?, summary_model = ?,
               embeddings_provider = ?, embeddings_base_url = ?, embeddings_model = ?,
               chat_provider = ?, chat_base_url = ?, chat_model = ?, updated_at = ?
            WHERE id = ?`,
          [
            payload.provider,
            null,
            outputDir,
            payload.language,
            payload.transcriptionModel,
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
             provider, api_key, output_dir, language, transcription_model, summary_model,
             embeddings_provider, embeddings_base_url, embeddings_model,
             chat_provider, chat_base_url, chat_model, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            payload.provider,
            null,
            outputDir,
            payload.language,
            payload.transcriptionModel,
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

      if (keyStorage && typeof payload.apiKey === 'string' && payload.apiKey.trim()) {
        keyStorage.set(`provider:${payload.provider}`, payload.apiKey.trim());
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
        message: `Provider ${payload.provider} validado localmente`,
      };
    },
  };
}

module.exports = {
  createSettingsService,
};
