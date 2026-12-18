const path = require('path');
const crypto = require('crypto');
const lancedb = require('@lancedb/lancedb');
const arrow = require('apache-arrow');

function buildSchema(dim) {
  return new arrow.Schema([
    new arrow.Field('id', new arrow.Utf8()),
    new arrow.Field('session_id', new arrow.Utf8()),
    new arrow.Field('session_name', new arrow.Utf8()),
    new arrow.Field('source', new arrow.Utf8()),
    new arrow.Field('chunk_index', new arrow.Int32()),
    new arrow.Field('text', new arrow.Utf8()),
    new arrow.Field('vector', new arrow.FixedSizeList(dim, new arrow.Field('item', new arrow.Float32(), true))),
  ]);
}

function tableNameFor(dim) {
  return `chunks_${dim}`;
}

function escapeSqlLiteral(value) {
  return String(value).replace(/'/g, "''");
}

async function createVectorStoreService(options) {
  const dataDirPath = options?.dataDirPath;
  if (!dataDirPath) {
    throw new Error('dataDirPath is required');
  }

  const db = await lancedb.connect(path.join(dataDirPath, 'vectors.lancedb'));

  async function getOrCreateTable(dim) {
    const name = tableNameFor(dim);
    const names = await db.tableNames();
    if (names.includes(name)) {
      return db.openTable(name);
    }
    const schema = buildSchema(dim);
    const emptyTable = lancedb.makeArrowTable([], { schema });
    return db.createTable(name, emptyTable);
  }

  // Indice de texto completo sobre los fragmentos, para la busqueda hibrida: los embeddings
  // encuentran mal nombres propios, cifras y siglas, que el indice de texto encuentra exactos.
  async function ensureFtsIndex(table) {
    const indices = await table.listIndices();
    if (indices.some((index) => index.columns?.includes('text'))) {
      return;
    }
    await table.createIndex('text', {
      config: lancedb.Index.fts({
        language: 'Spanish',
        stem: true,
        removeStopWords: true,
        asciiFolding: true,
        lowercase: true,
      }),
    });
  }

  // Cada add/delete crea una version nueva de la tabla y LanceDB conserva todas: sin compactar, la
  // carpeta crece con cada reindexado. optimize() compacta, borra las versiones viejas y agrega los
  // fragmentos nuevos al indice de texto.
  async function compact(table) {
    try {
      await table.optimize({ cleanupOlderThan: new Date() });
    } catch (error) {
      console.warn('LanceDB optimize failed:', error?.message || error);
    }
  }

  function sessionFilter({ sessionId, sessionIds }) {
    if (sessionId) {
      return `session_id = '${escapeSqlLiteral(sessionId)}'`;
    }
    if (Array.isArray(sessionIds)) {
      return `session_id IN (${sessionIds.map((id) => `'${escapeSqlLiteral(id)}'`).join(', ')})`;
    }
    return null;
  }

  // Tablas creadas antes de la busqueda hibrida: se les agrega el indice de texto al arrancar.
  const ready = (async () => {
    const names = await db.tableNames();
    for (const name of names.filter((tableName) => tableName.startsWith('chunks_'))) {
      try {
        const table = await db.openTable(name);
        if ((await table.countRows()) > 0) {
          await ensureFtsIndex(table);
        }
      } catch (error) {
        console.warn(`LanceDB FTS index for ${name} failed:`, error?.message || error);
      }
    }
  })();

  return {
    ready,

    async upsertSessionChunks(sessionId, sessionName, chunks) {
      if (!chunks || !chunks.length) {
        return;
      }

      const dim = chunks[0].vector.length;
      const rows = chunks.map((chunk) => ({
        id: crypto.randomUUID(),
        session_id: sessionId,
        session_name: sessionName,
        source: chunk.source,
        chunk_index: chunk.chunkIndex,
        text: chunk.text,
        vector: chunk.vector,
      }));

      const table = await getOrCreateTable(dim);
      await table.delete(`session_id = '${escapeSqlLiteral(sessionId)}'`);
      await table.add(rows);
      try {
        await ensureFtsIndex(table);
      } catch (error) {
        console.warn('LanceDB FTS index creation failed:', error?.message || error);
      }
      await compact(table);
    },

    // Busqueda por texto (BM25) en la tabla de la dimension dada. Si falla (p. ej. aun no existe el
    // indice), devuelve [] y el chat sigue funcionando solo con la busqueda vectorial.
    async searchText({ dim, text, sessionId, sessionIds, limit = 20 }) {
      if (!text || !String(text).trim() || (Array.isArray(sessionIds) && !sessionIds.length)) {
        return [];
      }
      const name = tableNameFor(dim);
      const names = await db.tableNames();
      if (!names.includes(name)) {
        return [];
      }
      try {
        const table = await db.openTable(name);
        let query = table.query().fullTextSearch(String(text)).limit(limit);
        const filter = sessionFilter({ sessionId, sessionIds });
        if (filter) {
          query = query.where(filter);
        }
        return await query.toArray();
      } catch (error) {
        console.warn('LanceDB full-text search failed:', error?.message || error);
        return [];
      }
    },

    // sessionIds: solo busca entre esas sesiones (las indexadas con el modelo actual). Una lista
    // vacia no devuelve nada; sin lista se busca en todo.
    async search({ vector, sessionId, sessionIds, limit = 6 }) {
      if (!vector || !vector.length) {
        return [];
      }
      if (Array.isArray(sessionIds) && !sessionIds.length) {
        return [];
      }

      const dim = vector.length;
      const name = tableNameFor(dim);
      const names = await db.tableNames();
      if (!names.includes(name)) {
        return [];
      }

      const table = await db.openTable(name);
      let query = table.vectorSearch(vector).distanceType('cosine').limit(limit);
      const filter = sessionFilter({ sessionId, sessionIds });
      if (filter) {
        query = query.where(filter);
      }
      return query.toArray();
    },

    async deleteSession(sessionId) {
      const names = await db.tableNames();
      const chunkTables = names.filter((name) => name.startsWith('chunks_'));
      await Promise.all(
        chunkTables.map(async (name) => {
          const table = await db.openTable(name);
          await table.delete(`session_id = '${escapeSqlLiteral(sessionId)}'`);
          await compact(table);
        })
      );
    },
  };
}

module.exports = { createVectorStoreService };
