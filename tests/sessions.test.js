const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { createDatabaseService } = require('../app/main/services/db.service');
const { createSessionsService } = require('../app/main/services/sessions.service');
const { makeSessionsService } = require('./helpers');

const chunk = (...bytes) => ({ data: new Uint8Array(bytes), mimeType: 'audio/webm;codecs=opus' });

test('valida nombre y modo de audio al crear', async () => {
  const { service } = await makeSessionsService();
  assert.throws(() => service.create({ name: 'ab', audioMode: 'mic' }), /entre 3 y 120/);
  assert.throws(() => service.create({ name: 'Reunion', audioMode: 'radio' }), /audioMode/);
  assert.equal(service.create({ name: 'Reunion', audioMode: 'mic' }).status, 'created');
});

test('ciclo grabar -> pausar -> reanudar -> detener', async () => {
  const { service } = await makeSessionsService();
  const { id } = service.create({ name: 'Reunion', audioMode: 'mic' });
  assert.equal(service.startRecording(id).status, 'recording');
  assert.throws(() => service.resumeRecording(id), /pausada/);
  assert.equal(service.pauseRecording(id).status, 'paused');
  assert.equal(service.resumeRecording(id).status, 'recording');
  service.appendAudioChunk(id, chunk(1));
  service.finalizeAudio(id, { mimeType: 'audio/webm' });
  const stopped = service.stopRecording(id);
  assert.equal(stopped.status, 'processing');
  assert.ok(stopped.durationSeconds >= 1);
  assert.throws(() => service.stopRecording(id), /no esta en grabacion/);
  service.deleteSession(id);
});

test('el audio se escribe en disco a medida que llega, en orden', async () => {
  const { service } = await makeSessionsService();
  const { id, sessionDir } = service.create({ name: 'Reunion', audioMode: 'mic' });
  service.startRecording(id);
  service.appendAudioChunk(id, chunk(1, 2, 3));
  service.appendAudioChunk(id, chunk(4, 5));
  assert.deepEqual([...fs.readFileSync(path.join(sessionDir, 'audio.webm'))], [1, 2, 3, 4, 5]);
  assert.equal(path.basename(service.finalizeAudio(id, {}).audioPath), 'audio.webm');
  service.cancelSession(id);
});

test('no acepta audio fuera de una grabacion ni finaliza sin audio', async () => {
  const { service } = await makeSessionsService();
  const { id } = service.create({ name: 'Reunion', audioMode: 'mic' });
  service.startRecording(id);
  assert.throws(() => service.finalizeAudio(id, {}), /No se capturo audio/);
  service.appendAudioChunk(id, chunk(1));
  service.finalizeAudio(id, {});
  service.stopRecording(id);
  assert.throws(() => service.appendAudioChunk(id, chunk(2)), /no esta grabando/);
  service.deleteSession(id);
});

test('al arrancar recupera las sesiones interrumpidas por un cierre', async () => {
  const first = await makeSessionsService();
  const withAudio = first.service.create({ name: 'Con audio', audioMode: 'mic' });
  first.service.startRecording(withAudio.id);
  first.service.appendAudioChunk(withAudio.id, chunk(7, 7));
  const withoutAudio = first.service.create({ name: 'Sin audio', audioMode: 'mic' });
  first.service.startRecording(withoutAudio.id);
  first.dbService.db.run("UPDATE sessions SET status = 'processing' WHERE id = ?", [withoutAudio.id]);
  first.dbService.save();

  // "reinicio": nueva base de datos cargada desde el mismo archivo
  const dbService = await createDatabaseService({ dataDirPath: first.dataDir });
  const service = createSessionsService({
    db: dbService.db,
    settingsService: { get: () => null, getForProcessing: () => ({}) },
    persist: dbService.save,
  });
  assert.equal(service.recoverInterruptedSessions(), 2);

  const recovered = service.getById(withAudio.id);
  assert.equal(recovered.status, 'error');
  assert.equal(path.basename(recovered.audioPath), 'audio.webm');
  assert.match(recovered.errorMessage, /reintenta/i);
  assert.equal(service.getById(withoutAudio.id).status, 'error');
  assert.deepEqual(service.hasActiveWork(), { recording: false, processing: false });
  assert.equal(service.recoverInterruptedSessions(), 0);
});

test('borrar una sesion en proceso cancela su proceso de Python', async () => {
  const cancelled = [];
  let release;
  const processManager = {
    runPostProcessing: () => new Promise((resolve) => { release = resolve; }),
    cancelSession: (sessionId) => cancelled.push(sessionId),
  };
  const { service, events } = await makeSessionsService({ processManager });
  const { id } = service.create({ name: 'Reunion', audioMode: 'mic' });
  service.startRecording(id);
  service.appendAudioChunk(id, chunk(1));
  service.finalizeAudio(id, {});
  service.stopRecording(id);
  service.retryProcessing(id); // arranca el procesamiento sin esperar el retardo de stopRecording

  service.deleteSession(id);
  assert.deepEqual(cancelled, [id]);

  // si el proceso viejo igual termina, su resultado se descarta
  release({ transcriptPath: 'x', summaryPath: 'y', metadataPath: 'z' });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(service.getById(id), null);
  assert.ok(!events.some((e) => e.channel === 'processing:completed'));
});
