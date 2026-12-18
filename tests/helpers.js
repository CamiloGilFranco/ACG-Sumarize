const fs = require('fs');
const os = require('os');
const path = require('path');
const { createDatabaseService } = require('../app/main/services/db.service');
const { createSessionsService } = require('../app/main/services/sessions.service');

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'adcagi-test-'));
}

async function makeSessionsService({ dataDir = makeTempDir(), processManager, ragService } = {}) {
  const dbService = await createDatabaseService({ dataDirPath: dataDir });
  const settingsService = {
    get: () => ({ outputDir: path.join(dataDir, 'sessions'), transcriptionProvider: 'openai' }),
    getForProcessing: () => ({ language: 'es' }),
  };
  const events = [];
  const service = createSessionsService({
    db: dbService.db,
    settingsService,
    processManager,
    ragService,
    persist: dbService.save,
    emit: (channel, payload) => events.push({ channel, payload }),
  });
  return { service, dbService, dataDir, events };
}

module.exports = { makeTempDir, makeSessionsService };
