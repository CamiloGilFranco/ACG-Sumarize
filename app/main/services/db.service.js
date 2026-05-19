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
  fs.writeFileSync(dbPath, Buffer.from(db.export()));

  const save = () => {
    fs.writeFileSync(dbPath, Buffer.from(db.export()));
  };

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
