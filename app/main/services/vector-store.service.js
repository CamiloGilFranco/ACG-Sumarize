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

  return {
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
    },

    async search({ vector, sessionId, limit = 6 }) {
      if (!vector || !vector.length) {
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
      if (sessionId) {
        query = query.where(`session_id = '${escapeSqlLiteral(sessionId)}'`);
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
        })
      );
    },
  };
}

module.exports = { createVectorStoreService };
