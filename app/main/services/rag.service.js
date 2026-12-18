const fs = require('fs');

// Subirlo cuando cambie la forma de trocear o el texto que se indexa: las sesiones indexadas con una
// version anterior se reindexan solas al arrancar la app (ver reindexOutdatedSessions).
// v2: troceado por oraciones, sin cabeceras ni bloques ```markdown en el resumen.
const CHUNKER_VERSION = 2;

function nowIso() {
  return new Date().toISOString();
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

function rowFromExec(result) {
  return rowsFromExec(result)[0] || null;
}

function safeReadFile(filePath) {
  if (!filePath) return '';
  try {
    return fs.readFileSync(filePath, 'utf-8');
  } catch (_error) {
    return '';
  }
}

// Fecha local (YYYY-MM-DD) de una sesion, para que el chat pueda ubicar las reuniones en el tiempo.
function formatSessionDate(iso) {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString('en-CA');
}

// Mantener en sincronia con app/renderer/src/utils/markdown.js.
const WRAPPED_FENCE = /^(\s*#[^\n]*\r?\n\s*)?```(markdown|md)?[ \t]*\r?\n([\s\S]*?)\r?\n```\s*$/;

function stripWrappingCodeFence(text) {
  const source = String(text || '');
  const match = WRAPPED_FENCE.exec(source);
  if (!match) return source;
  const [, heading = '', language, inner] = match;
  if (!language && inner.includes('```')) return source;
  return `${heading}${inner.trim()}\n`;
}

// Quita lo que el worker agrega alrededor del contenido real ("# Transcripcion", "Sesion: ...",
// "[Parte 1/4]", "# Resumen") para que no ocupe espacio ni ensucie los fragmentos.
function cleanIndexableText(text) {
  return stripWrappingCodeFence(text)
    .replace(/\r\n?/g, '\n')
    .replace(/^#\s*(Transcripcion|Resumen)\s*$/gim, '')
    .replace(/^Sesion:.*$/im, '')
    .replace(/^\[Parte \d+\/\d+\]\s*$/gim, '\n')
    .trim();
}

// Divide en oraciones conservando la puntuacion. Whisper devuelve cada parte de 10 minutos como un
// solo bloque sin saltos de linea, asi que la unidad util para trocear es la oracion, no el parrafo.
function splitSentences(paragraph) {
  const sentences = paragraph.match(/[^.!?…]+(?:[.!?…]+["'»)\]]*|$)/g) || [paragraph];
  return sentences.map((sentence) => sentence.trim()).filter(Boolean);
}

// Ultimo recurso para "oraciones" enormes sin puntuacion: cortar entre palabras, nunca dentro de una.
function splitByWords(text, maxSize) {
  const pieces = [];
  let current = '';
  text
    .split(/\s+/)
    // una "palabra" mas larga que el fragmento (p. ej. una URL enorme) se corta igual
    .flatMap((word) => word.match(new RegExp(`.{1,${maxSize}}`, 'g')) || [])
    .forEach((word) => {
      const candidate = current ? `${current} ${word}` : word;
      if (candidate.length > maxSize && current) {
        pieces.push(current);
        current = word;
      } else {
        current = candidate;
      }
    });
  if (current) pieces.push(current);
  return pieces;
}

function chunkText(text, { source, targetSize = 1200, overlap = 200 } = {}) {
  const clean = String(text || '').trim();
  if (!clean) {
    return [];
  }
  // El solapamiento no puede ocupar el fragmento entero, o los fragmentos crecerian sin limite.
  const maxOverlap = Math.min(overlap, Math.floor(targetSize / 2));

  // Unidades: parrafos cortos enteros, o las oraciones de los parrafos largos. "breakBefore" indica
  // si la unidad empieza un parrafo nuevo (se une con linea en blanco) o sigue el anterior (espacio).
  const units = [];
  clean
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean)
    .forEach((paragraph) => {
      if (paragraph.length <= targetSize) {
        units.push({ text: paragraph, breakBefore: true });
        return;
      }
      splitSentences(paragraph)
        .flatMap((sentence) => (sentence.length > targetSize ? splitByWords(sentence, targetSize) : [sentence]))
        .forEach((piece, index) => units.push({ text: piece, breakBefore: index === 0 }));
    });

  const join = (list) =>
    list.map((unit, index) => (index === 0 ? unit.text : `${unit.breakBefore ? '\n\n' : ' '}${unit.text}`)).join('');

  const windows = [];
  let current = [];
  let currentSize = 0;

  units.forEach((unit) => {
    const addedSize = unit.text.length + (current.length ? 2 : 0);
    if (current.length && currentSize + addedSize > targetSize) {
      windows.push(join(current));
      // Solapamiento: las ultimas oraciones del fragmento anterior abren el siguiente, para no
      // perder el contexto de una idea que cae justo en el corte.
      const carried = [];
      let carriedSize = 0;
      for (let i = current.length - 1; i >= 0; i -= 1) {
        const size = current[i].text.length + 1;
        if (carriedSize + size > maxOverlap) break;
        carried.unshift(current[i]);
        carriedSize += size;
      }
      current = carried;
      currentSize = carriedSize;
    }
    current.push(unit);
    currentSize += unit.text.length + (current.length > 1 ? 2 : 0);
  });
  if (current.length) {
    windows.push(join(current));
  }

  return windows.map((chunkTextValue, index) => ({ source, chunkIndex: index, text: chunkTextValue }));
}

// Texto con el que se busca: la pregunta y, si hay conversacion previa, tambien la pregunta unida a
// las ultimas del usuario. Asi "¿y quien quedo a cargo de eso?" encuentra de que se estaba hablando,
// sin que una pregunta que cambia de tema quede atada al historial.
function buildRetrievalQueries(question, history) {
  const previousUserTurns = (history || [])
    .filter((item) => item?.role === 'user' && item.content)
    .slice(-2)
    .map((item) => String(item.content).trim());
  if (!previousUserTurns.length) {
    return [question];
  }
  return [question, [...previousUserTurns, question].join('\n')];
}

function mergeMatches(resultSets) {
  const byChunk = new Map();
  resultSets.flat().forEach((match) => {
    const key = match.id || `${match.session_id}:${match.source}:${match.chunk_index}`;
    const existing = byChunk.get(key);
    if (!existing || match._distance < existing._distance) {
      byChunk.set(key, match);
    }
  });
  return [...byChunk.values()].sort((a, b) => (a._distance ?? 0) - (b._distance ?? 0));
}

const chunkKey = (match) => match.id || `${match.session_id}:${match.source}:${match.chunk_index}`;

// Reciprocal Rank Fusion: combina rankings de escalas distintas (distancia coseno y puntaje BM25)
// usando solo la posicion de cada fragmento en cada lista. k=60 es el valor estandar.
function fuseRankings(rankings, k = 60) {
  const scores = new Map();
  rankings.forEach((ranking) => {
    ranking.forEach((match, rank) => {
      const key = chunkKey(match);
      const entry = scores.get(key) || { match, score: 0 };
      entry.score += 1 / (k + rank + 1);
      scores.set(key, entry);
    });
  });
  return [...scores.values()].sort((a, b) => b.score - a.score).map((entry) => entry.match);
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

  // Sesiones cuyos vectores se generaron con el modelo y proveedor configurados ahora. Solo esas se
  // pueden comparar con el embedding de la pregunta: vectores de otro modelo (aunque tengan la misma
  // dimension) no son comparables y devolverian fragmentos sin relacion.
  function searchableSessions(settings) {
    const result = db.exec(
      `SELECT id, name, started_at FROM sessions
       WHERE embeddings_model_used = ? AND COALESCE(embeddings_provider_used, '') = ?
       ORDER BY started_at ASC`,
      [settings.embeddingsModel, settings.embeddingsProvider || '']
    );
    return rowsFromExec(result);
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
           embeddings_model_used = ?, embeddings_provider_used = ?, embeddings_chunker_version = ?
       WHERE id = ?`,
      ['ready', null, nowIso(), modelUsed, providerUsed, CHUNKER_VERSION, sessionId]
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
      row.embeddings_provider_used === settings.embeddingsProvider &&
      Number(row.embeddings_chunker_version || 0) >= CHUNKER_VERSION
    ) {
      return;
    }

    setStatus(sessionId, 'indexing', null);

    try {
      const transcriptText = cleanIndexableText(safeReadFile(row.transcript_path));
      const summaryText = cleanIndexableText(safeReadFile(row.summary_path));
      const chunks = [
        ...chunkText(transcriptText, { source: 'transcript' }),
        ...chunkText(summaryText, { source: 'summary' }),
      ];

      if (!chunks.length) {
        setStatus(sessionId, 'error', 'No hay contenido de transcripcion/resumen disponible para indexar todavia.');
        return;
      }

      const embedResult = await processManager.runEmbeddings({
        sessionId,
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
      if (!readSessionRow(sessionId)) {
        return; // la sesion se borro mientras se indexaba
      }
      console.error(`Embeddings indexing failed for session ${sessionId}:`, error);
      setStatus(sessionId, 'error', String(error.message || error));
    }
  }

  // Reindexa, de a una, las sesiones ya indexadas con el modelo actual pero con un troceado anterior.
  // Mientras tanto siguen siendo buscables con sus fragmentos viejos (mismo modelo).
  async function reindexOutdatedSessions() {
    const settings = settingsService.getForProcessing();
    if (!settings?.embeddingsModel) return 0;
    const outdated = searchableSessions(settings)
      .map((session) => readSessionRow(session.id))
      .filter((row) => row && Number(row.embeddings_chunker_version || 0) < CHUNKER_VERSION);
    for (const row of outdated) {
      await indexSession(row.id);
    }
    if (outdated.length) {
      console.info(`Reindexed ${outdated.length} session(s) with chunker v${CHUNKER_VERSION}`);
    }
    return outdated.length;
  }

  // Indexa, de a una, todas las sesiones completadas que no estan listas para el chat (nunca
  // indexadas, con error o indexadas con otro modelo). Corre en segundo plano.
  let indexAllRunning = false;
  function indexAllPending() {
    const settings = settingsService.getForProcessing();
    if (!settings?.embeddingsModel) {
      throw new Error('Configura el modelo de embeddings en Configuracion antes de indexar.');
    }
    const pending = rowsFromExec(
      db.exec(
        `SELECT id FROM sessions
         WHERE status = 'completed'
           AND COALESCE(embeddings_status, '') != 'indexing'
           AND (COALESCE(embeddings_status, '') != 'ready'
                OR COALESCE(embeddings_model_used, '') != ?
                OR COALESCE(embeddings_provider_used, '') != ?)
         ORDER BY started_at DESC`,
        [settings.embeddingsModel, settings.embeddingsProvider || '']
      )
    ).map((row) => row.id);

    if (!pending.length || indexAllRunning) {
      return { queued: indexAllRunning ? 0 : pending.length };
    }
    indexAllRunning = true;
    (async () => {
      for (const id of pending) {
        await indexSession(id, { force: true });
      }
    })()
      .catch((error) => console.error('Index all failed:', error))
      .finally(() => {
        indexAllRunning = false;
      });
    return { queued: pending.length };
  }

  async function query({ question, sessionId, history, topK = 8 }) {
    const settings = settingsService.getForProcessing();
    if (!settings?.embeddingsModel) {
      throw new Error('Configura el modelo de embeddings en Configuracion antes de usar el chat.');
    }

    const sessions = searchableSessions(settings);
    const sessionIds = sessionId ? sessions.filter((s) => s.id === sessionId).map((s) => s.id) : sessions.map((s) => s.id);
    if (sessionId && !sessionIds.length) {
      throw new Error('Esta sesion no esta indexada con el modelo de embeddings actual. Reindexala para usar el chat.');
    }
    if (!sessionIds.length) {
      return { matches: [], sessions };
    }

    const queries = buildRetrievalQueries(question, history);
    const embedResult = await processManager.runEmbeddings({
      texts: queries,
      embeddingsProvider: settings.embeddingsProvider,
      embeddingsApiKey: settings.embeddingsApiKey,
      embeddingsBaseUrl: settings.embeddingsBaseUrl,
      embeddingsModel: settings.embeddingsModel,
    });

    if (embedResult?.error) {
      throw new Error(embedResult.error);
    }

    const vectors = embedResult?.embeddings || [];
    if (!vectors[0]) {
      throw new Error('No se pudo generar el embedding de la pregunta.');
    }

    // Global chat: a plain top-K nearest-neighbor search over the pooled corpus lets a single
    // long/content-heavy session's chunks crowd out every other session. Pull a larger candidate
    // pool, then cap how many chunks any single session can contribute.
    const poolSize = sessionId ? topK : Math.max(topK * 4, 30);
    const [vectorSets, textSets] = await Promise.all([
      Promise.all(vectors.filter(Boolean).map((vector) => vectorStore.search({ vector, sessionIds, limit: poolSize }))),
      // Busqueda hibrida: la misma consulta por texto completo (nombres, cifras, siglas).
      vectorStore.searchText
        ? Promise.all(
            queries.map((text) => vectorStore.searchText({ dim: vectors[0].length, text, sessionIds, limit: poolSize }))
          )
        : Promise.resolve([]),
    ]);
    const pool = fuseRankings([mergeMatches(vectorSets), ...textSets.filter((set) => set.length)]);

    if (sessionId) {
      return { matches: pool.slice(0, topK), sessions };
    }

    const PER_SESSION_CAP = 3;
    const perSessionCount = new Map();
    const diversified = [];
    for (const match of pool) {
      const count = perSessionCount.get(match.session_id) || 0;
      if (count >= PER_SESSION_CAP) continue;
      perSessionCount.set(match.session_id, count + 1);
      diversified.push(match);
      if (diversified.length >= topK) break;
    }

    return { matches: diversified, sessions };
  }

  // Respuestas que el usuario detuvo antes de que empezara el streaming (mientras se buscaba).
  const cancelledRequests = new Set();

  function cancelChat(requestId) {
    if (!requestId) return;
    cancelledRequests.add(requestId);
    processManager.cancelJob?.(`chat:${requestId}`, 'Respuesta detenida.');
  }

  async function chatStream({ requestId, question, sessionId, history }, onEvent) {
    const { matches, sessions } = await query({ question, sessionId, history });
    if (cancelledRequests.delete(requestId)) {
      return;
    }
    const dateBySession = new Map(sessions.map((session) => [session.id, formatSessionDate(session.started_at)]));
    const sources = matches.map((match) => ({
      sessionId: match.session_id,
      sessionName: match.session_name,
      sessionDate: dateBySession.get(match.session_id) || '',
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
        // Lista de reuniones disponibles con su fecha, para preguntas como "la ultima reunion".
        sessions: (sessionId ? sessions.filter((s) => s.id === sessionId) : sessions).map((session) => ({
          name: session.name,
          date: formatSessionDate(session.started_at),
        })),
        today: formatSessionDate(nowIso()),
        history: history || [],
        jobKey: requestId ? `chat:${requestId}` : null,
      },
      onEvent
    );
    cancelledRequests.delete(requestId);
  }

  async function deleteSessionVectors(sessionId) {
    await vectorStore.deleteSession(sessionId);
  }

  return { indexSession, reindexOutdatedSessions, indexAllPending, query, chatStream, cancelChat, deleteSessionVectors };
}

module.exports = {
  createRagService,
  chunkText,
  cleanIndexableText,
  stripWrappingCodeFence,
  buildRetrievalQueries,
  mergeMatches,
  fuseRankings,
  CHUNKER_VERSION,
};
