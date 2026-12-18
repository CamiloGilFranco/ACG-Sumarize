const test = require('node:test');
const assert = require('node:assert/strict');
const { createDatabaseService } = require('../app/main/services/db.service');
const { createRagService, buildRetrievalQueries, mergeMatches, fuseRankings } = require('../app/main/services/rag.service');
const { makeTempDir } = require('./helpers');

test('buildRetrievalQueries suma las ultimas preguntas del usuario solo si hay historial', () => {
  assert.deepEqual(buildRetrievalQueries('¿Que se acordo?', []), ['¿Que se acordo?']);
  const queries = buildRetrievalQueries('¿Y quien quedo a cargo?', [
    { role: 'user', content: 'Primera' },
    { role: 'assistant', content: 'respuesta' },
    { role: 'user', content: '¿Que paso con el despliegue?' },
  ]);
  assert.equal(queries.length, 2);
  assert.equal(queries[0], '¿Y quien quedo a cargo?');
  assert.equal(queries[1], 'Primera\n¿Que paso con el despliegue?\n¿Y quien quedo a cargo?');
});

test('mergeMatches deduplica fragmentos y conserva la mejor distancia', () => {
  const merged = mergeMatches([
    [{ id: 'a', _distance: 0.5 }, { id: 'b', _distance: 0.2 }],
    [{ id: 'a', _distance: 0.1 }],
  ]);
  assert.deepEqual(merged.map((m) => [m.id, m._distance]), [['a', 0.1], ['b', 0.2]]);
});

test('fuseRankings premia los fragmentos que aparecen arriba en ambas busquedas', () => {
  const vector = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  const text = [{ id: 'c' }, { id: 'd' }];
  // 'c' es tercero por similitud pero primero por texto (p. ej. contiene la sigla exacta)
  assert.deepEqual(fuseRankings([vector, text]).map((m) => m.id), ['c', 'a', 'b', 'd']);
});

async function setup() {
  const dbService = await createDatabaseService({ dataDirPath: makeTempDir() });
  const insert = (id, name, startedAt, model) =>
    dbService.db.run(
      `INSERT INTO sessions (id, name, audio_mode, status, provider_used, started_at, session_dir, created_at, updated_at,
         embeddings_status, embeddings_model_used, embeddings_provider_used)
       VALUES (?, ?, 'mic', 'completed', 'openai', ?, 'x', ?, ?, 'ready', ?, 'openai')`,
      [id, name, startedAt, startedAt, startedAt, model]
    );
  insert('s-old', 'Reunion vieja', '2026-09-01T15:00:00.000Z', 'text-embedding-ada-002');
  insert('s1', 'Planning 1', '2026-09-08T15:00:00.000Z', 'text-embedding-3-small');
  insert('s2', 'Planning 2', '2026-09-15T15:00:00.000Z', 'text-embedding-3-small');
  dbService.db.run(
    `INSERT INTO sessions (id, name, audio_mode, status, provider_used, started_at, session_dir, created_at, updated_at, embeddings_status)
     VALUES ('s-new', 'Sin indexar', 'mic', 'completed', 'openai', '2026-09-22T15:00:00.000Z', 'x', 'x', 'x', 'not_requested')`
  );

  const searches = [];
  const chatPayloads = [];
  const embedCalls = [];
  const vectorStore = {
    searchText: async ({ text }) => (text.includes('GHT') ? [{ id: 's2-c', session_id: 's2', session_name: 's2', source: 'transcript', text: 'GHT' }] : []),
    search: async (params) => {
      searches.push(params);
      return params.sessionIds.map((id, i) => ({
        id: `${id}-c`, session_id: id, session_name: id, source: 'summary', text: `texto ${id}`, _distance: i / 10,
      }));
    },
  };
  const processManager = {
    runEmbeddings: async ({ texts }) => {
      embedCalls.push(texts);
      return { embeddings: texts.map(() => [0.1, 0.2]) };
    },
    runChatStream: async (payload) => {
      chatPayloads.push(payload);
    },
    cancelJob: () => true,
  };
  const settingsService = {
    getForProcessing: () => ({ embeddingsModel: 'text-embedding-3-small', embeddingsProvider: 'openai', chatProvider: 'openai' }),
  };
  const rag = createRagService({ db: dbService.db, settingsService, processManager, vectorStore });
  return { rag, searches, chatPayloads, embedCalls, dbService };
}

test('el chat global solo busca en sesiones indexadas con el modelo actual', async () => {
  const { rag, searches } = await setup();
  const { matches } = await rag.query({ question: 'hola' });
  assert.deepEqual(searches[0].sessionIds, ['s1', 's2']);
  assert.ok(!matches.some((m) => m.session_id === 's-old'));
});

test('el chat de una sesion con vectores de otro modelo pide reindexar', async () => {
  const { rag } = await setup();
  await assert.rejects(rag.query({ question: 'hola', sessionId: 's-old' }), /Reindexala/);
  const { matches } = await rag.query({ question: 'hola', sessionId: 's1' });
  assert.deepEqual(matches.map((m) => m.session_id), ['s1']);
});

test('una pregunta de seguimiento busca tambien con el historial', async () => {
  const { rag, embedCalls, searches } = await setup();
  await rag.query({ question: '¿y eso?', history: [{ role: 'user', content: 'el despliegue' }] });
  assert.deepEqual(embedCalls[0], ['¿y eso?', 'el despliegue\n¿y eso?']);
  assert.equal(searches.length, 2);
});

test('el chat recibe la fecha de cada fuente y la lista de reuniones', async () => {
  const { rag, chatPayloads } = await setup();
  const events = [];
  await rag.chatStream({ question: '¿Que paso en la ultima reunion?' }, (e) => events.push(e));
  const sources = events.find((e) => e.type === 'sources').sources;
  assert.ok(sources.every((s) => /^\d{4}-\d{2}-\d{2}$/.test(s.sessionDate)));
  const payload = chatPayloads[0];
  assert.deepEqual(payload.sessions.map((s) => s.name), ['Planning 1', 'Planning 2']);
  assert.match(payload.today, /^\d{4}-\d{2}-\d{2}$/);
});

test('la busqueda hibrida sube los fragmentos que coinciden por texto', async () => {
  const { rag } = await setup();
  // por similitud s1 va primero; s2-c tambien aparece primero por texto ("GHT") y la fusion lo sube
  const { matches } = await rag.query({ question: '¿Que paso con GHT?' });
  assert.equal(matches[0].session_id, 's2');
  assert.equal(matches[0].id, 's2-c');
});

test('indexAllPending encola solo las sesiones que el chat no puede ver', async () => {
  const { rag } = await setup();
  // s-old (indexada con otro modelo) y s-new (sin indexar); s1 y s2 ya estan listas
  assert.deepEqual(rag.indexAllPending(), { queued: 2 });
});

test('detener una respuesta antes del streaming no llama al modelo', async () => {
  const { rag, chatPayloads } = await setup();
  const events = [];
  const pending = rag.chatStream({ requestId: 'r1', question: 'hola' }, (e) => events.push(e));
  rag.cancelChat('r1');
  await pending;
  assert.equal(chatPayloads.length, 0);
});
