const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');

function runMigrations(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS settings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      provider TEXT NOT NULL,
      api_key TEXT,
      output_dir TEXT NOT NULL,
      language TEXT NOT NULL DEFAULT 'es',
      transcription_model TEXT NOT NULL,
      summary_model TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      audio_mode TEXT NOT NULL,
      status TEXT NOT NULL,
      provider_used TEXT NOT NULL,
      mic_device_id TEXT,
      mic_device_label TEXT,
      system_source_id TEXT,
      system_source_label TEXT,
      summary_context TEXT,
      ingestion_mode TEXT,
      source_path TEXT,
      source_type TEXT,
      started_at TEXT NOT NULL,
      ended_at TEXT,
      duration_seconds INTEGER,
      session_dir TEXT NOT NULL,
      audio_path TEXT,
      transcript_path TEXT,
      summary_path TEXT,
      metadata_path TEXT,
      error_code TEXT,
      error_message TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);

  const alterStatements = [
    'ALTER TABLE sessions ADD COLUMN mic_device_id TEXT',
    'ALTER TABLE sessions ADD COLUMN mic_device_label TEXT',
    'ALTER TABLE sessions ADD COLUMN system_source_id TEXT',
    'ALTER TABLE sessions ADD COLUMN system_source_label TEXT',
    'ALTER TABLE sessions ADD COLUMN summary_context TEXT',
    'ALTER TABLE sessions ADD COLUMN ingestion_mode TEXT',
    'ALTER TABLE sessions ADD COLUMN source_path TEXT',
    'ALTER TABLE sessions ADD COLUMN source_type TEXT',
    'ALTER TABLE settings ADD COLUMN transcription_provider TEXT',
    'ALTER TABLE settings ADD COLUMN transcription_base_url TEXT',
    'ALTER TABLE settings ADD COLUMN summary_provider TEXT',
    'ALTER TABLE settings ADD COLUMN summary_base_url TEXT',
    'ALTER TABLE settings ADD COLUMN embeddings_provider TEXT',
    'ALTER TABLE settings ADD COLUMN embeddings_base_url TEXT',
    'ALTER TABLE settings ADD COLUMN embeddings_model TEXT',
    'ALTER TABLE settings ADD COLUMN chat_provider TEXT',
    'ALTER TABLE settings ADD COLUMN chat_base_url TEXT',
    'ALTER TABLE settings ADD COLUMN chat_model TEXT',
    'ALTER TABLE sessions ADD COLUMN index_to_chat INTEGER',
    'ALTER TABLE sessions ADD COLUMN embeddings_status TEXT',
    'ALTER TABLE sessions ADD COLUMN embeddings_error TEXT',
    'ALTER TABLE sessions ADD COLUMN embeddings_indexed_at TEXT',
    'ALTER TABLE sessions ADD COLUMN embeddings_model_used TEXT',
    'ALTER TABLE sessions ADD COLUMN embeddings_provider_used TEXT',
    'ALTER TABLE sessions ADD COLUMN embeddings_chunker_version INTEGER',
  ];
  alterStatements.forEach((statement) => {
    try {
      db.run(statement);
    } catch (_error) {
    }
  });
}

function getWasmPath() {
  return path.resolve(__dirname, '..', '..', '..', 'node_modules', 'sql.js', 'dist', 'sql-wasm.wasm');
}

async function createDatabaseService(options) {
  const dirPath = options?.dataDirPath;

  if (!dirPath) {
    throw new Error('dataDirPath is required');
  }

  fs.mkdirSync(dirPath, { recursive: true });
  const dbPath = path.join(dirPath, 'app.db');
  const SQL = await initSqlJs({
    locateFile: () => getWasmPath(),
  });

  let db;
  if (fs.existsSync(dbPath)) {
    const fileBuffer = fs.readFileSync(dbPath);
    db = new SQL.Database(fileBuffer);
  } else {
    db = new SQL.Database();
  }

  runMigrations(db);

  // sql.js mantiene la base en memoria y se vuelca completa al disco en cada cambio. Escribir directo
  // sobre app.db deja el archivo corrupto si la app se cierra o se corta la luz a mitad de la
  // escritura; por eso se escribe a un temporal y se reemplaza con rename, que es atomico.
  const save = () => {
    const tmpPath = `${dbPath}.tmp`;
    fs.writeFileSync(tmpPath, Buffer.from(db.export()));
    try {
      fs.renameSync(tmpPath, dbPath);
    } catch (_error) {
      // En Windows el rename puede fallar si otro proceso (p. ej. un antivirus) tiene app.db abierto
      // un instante. Se reintenta una vez y, si sigue fallando, se escribe directo como antes.
      try {
        fs.renameSync(tmpPath, dbPath);
      } catch (_retryError) {
        fs.writeFileSync(dbPath, fs.readFileSync(tmpPath));
        fs.rmSync(tmpPath, { force: true });
      }
    }
  };

  save();

  return {
    db,
    dbPath,
    save,
    ready: true,
    close: () => db.close(),
  };
}

module.exports = {
  createDatabaseService,
};
