const fs = require('fs');

function nowIso() {
  return new Date().toISOString();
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

function safeReadFile(filePath) {
  if (!filePath) return '';
  try {
    return fs.readFileSync(filePath, 'utf-8');
  } catch (_error) {
    return '';
  }
}

function chunkText(text, { source, targetSize = 1200, overlap = 150 } = {}) {
  const clean = String(text || '').trim();
  if (!clean) {
    return [];
  }

  const paragraphs = clean
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);

  const windows = [];
  let current = '';

  const flush = () => {
    if (current.trim()) {
      windows.push(current.trim());
    }
    current = '';
  };

  paragraphs.forEach((paragraph) => {
    if (paragraph.length > targetSize) {
      flush();
      let start = 0;
      while (start < paragraph.length) {
        const end = Math.min(start + targetSize, paragraph.length);
        windows.push(paragraph.slice(start, end));
        if (end >= paragraph.length) break;
        start = end - overlap;
      }
      return;
    }

    const candidate = current ? `${current}\n\n${paragraph}` : paragraph;
    if (candidate.length > targetSize) {
      flush();
      current = paragraph;
    } else {
      current = candidate;
    }
  });
  flush();

  return windows.map((chunkTextValue, index) => ({ source, chunkIndex: index, text: chunkTextValue }));
}

function createRagService(options) {
  const db = options?.db;
  const settingsService = options?.settingsService;
  const processManager = options?.processManager;
  const vectorStore = options?.vectorStore;
  const persist = options?.persist;
  const emit = options?.emit;

  if (!db || !settingsService || !processManager || !vectorStore) {
    throw new Error('createRagService requires db, settingsService, processManager and vectorStore');
  }

  function readSessionRow(sessionId) {
    const result = db.exec('SELECT * FROM sessions WHERE id = ? LIMIT 1', [sessionId]);
    return rowFromExec(result);
  }

  function persistIfPossible() {
    if (typeof persist === 'function') {
      persist();
    }
  }

  function emitStatus(sessionId, status, errorMessage) {
    if (typeof emit === 'function') {
      emit('session:embeddingsStatusChanged', { sessionId, status, error: errorMessage || null });
    }
  }

  function setStatus(sessionId, status, errorMessage) {
    db.run('UPDATE sessions SET embeddings_status = ?, embeddings_error = ? WHERE id = ?', [
      status,
      errorMessage || null,
      sessionId,
    ]);
    persistIfPossible();
    emitStatus(sessionId, status, errorMessage);
  }

  function markIndexed(sessionId, modelUsed, providerUsed) {
    db.run(
      `UPDATE sessions
       SET embeddings_status = ?, embeddings_error = ?, embeddings_indexed_at = ?,
           embeddings_model_used = ?, embeddings_provider_used = ?
       WHERE id = ?`,
      ['ready', null, nowIso(), modelUsed, providerUsed, sessionId]
    );
    persistIfPossible();
    emitStatus(sessionId, 'ready', null);
  }

  async function indexSession(sessionId, { force = false } = {}) {
    const settings = settingsService.getForProcessing();
    if (!settings?.embeddingsModel) {
      setStatus(sessionId, 'error', 'Configura el modelo de embeddings en Configuracion antes de indexar.');
      return;
    }

    const row = readSessionRow(sessionId);
    if (!row) {
      return;
    }

    if (force) {
      db.run('UPDATE sessions SET index_to_chat = 1 WHERE id = ?', [sessionId]);
      persistIfPossible();
    }

    if (
      !force &&
      row.embeddings_status === 'ready' &&
      row.embeddings_model_used === settings.embeddingsModel &&
      row.embeddings_provider_used === settings.embeddingsProvider
    ) {
      return;
    }

    setStatus(sessionId, 'indexing', null);

    try {
      const transcriptText = safeReadFile(row.transcript_path);
      const summaryText = safeReadFile(row.summary_path);
      const chunks = [
        ...chunkText(transcriptText, { source: 'transcript' }),
        ...chunkText(summaryText, { source: 'summary' }),
      ];

      if (!chunks.length) {
        setStatus(sessionId, 'error', 'No hay contenido de transcripcion/resumen disponible para indexar todavia.');
        return;
      }

      const embedResult = await processManager.runEmbeddings({
        sessionDir: row.session_dir,
        sessionName: row.name,
        texts: chunks.map((chunk) => chunk.text),
        embeddingsProvider: settings.embeddingsProvider,
        embeddingsApiKey: settings.embeddingsApiKey,
        embeddingsBaseUrl: settings.embeddingsBaseUrl,
        embeddingsModel: settings.embeddingsModel,
      });

      if (embedResult?.error) {
        throw new Error(embedResult.error);
      }

      const vectors = embedResult?.embeddings || [];
      const rows = chunks
        .map((chunk, index) => ({ ...chunk, vector: vectors[index] }))
        .filter((chunk) => Array.isArray(chunk.vector) && chunk.vector.length > 0);

      if (!rows.length) {
        throw new Error('El proveedor de embeddings no devolvio vectores validos.');
      }

      await vectorStore.upsertSessionChunks(sessionId, row.name, rows);
      markIndexed(sessionId, settings.embeddingsModel, settings.embeddingsProvider);
    } catch (error) {
      setStatus(sessionId, 'error', String(error.message || error));
    }
  }

  async function query({ question, sessionId, topK = 8 }) {
    const settings = settingsService.getForProcessing();
    if (!settings?.embeddingsModel) {
      throw new Error('Configura el modelo de embeddings en Configuracion antes de usar el chat.');
    }

    const embedResult = await processManager.runEmbeddings({
      texts: [question],
      embeddingsProvider: settings.embeddingsProvider,
      embeddingsApiKey: settings.embeddingsApiKey,
      embeddingsBaseUrl: settings.embeddingsBaseUrl,
      embeddingsModel: settings.embeddingsModel,
    });

    if (embedResult?.error) {
      throw new Error(embedResult.error);
    }

    const vector = embedResult?.embeddings?.[0];
    if (!vector) {
      throw new Error('No se pudo generar el embedding de la pregunta.');
    }

    if (sessionId) {
      return vectorStore.search({ vector, sessionId, limit: topK });
    }

    // Global chat: a plain top-K nearest-neighbor search over the pooled corpus lets a single
    // long/content-heavy session's chunks crowd out every other session (e.g. a 30-minute
    // session dominates all K slots and a 2-minute session never surfaces, even for questions
    // that are specifically about it). Pull a larger candidate pool, then cap how many chunks
    // any single session can contribute, so the final context stays representative across
    // sessions instead of just the single closest match.
    const POOL_SIZE = Math.max(topK * 4, 30);
    const PER_SESSION_CAP = 3;

    const pool = await vectorStore.search({ vector, sessionId: undefined, limit: POOL_SIZE });

    const perSessionCount = new Map();
    const diversified = [];
    for (const match of pool) {
      const count = perSessionCount.get(match.session_id) || 0;
      if (count >= PER_SESSION_CAP) continue;
      perSessionCount.set(match.session_id, count + 1);
      diversified.push(match);
      if (diversified.length >= topK) break;
    }

    return diversified;
  }

  async function chatStream({ question, sessionId, history }, onEvent) {
    const matches = await query({ question, sessionId });
    const sources = matches.map((match) => ({
      sessionName: match.session_name,
      source: match.source,
      text: match.text,
    }));
    onEvent({ type: 'sources', sources });

    const settings = settingsService.getForProcessing();
    await processManager.runChatStream(
      {
        provider: settings?.chatProvider,
        apiKey: settings?.chatApiKey,
        baseUrl: settings?.chatBaseUrl,
        model: settings?.chatModel,
        question,
        context: sources,
        history: history || [],
      },
      onEvent
    );
  }

  async function deleteSessionVectors(sessionId) {
    await vectorStore.deleteSession(sessionId);
  }

  return { indexSession, query, chatStream, deleteSessionVectors };
}

module.exports = { createRagService };
