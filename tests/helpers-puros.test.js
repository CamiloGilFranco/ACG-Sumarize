const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { chunkText, cleanIndexableText, stripWrappingCodeFence } = require('../app/main/services/rag.service');
const { parseRange } = require('../app/main/app-protocol');
const { redactSecrets } = require('../app/main/utils/logger');
const { validateSettingsPayload } = require('../app/main/services/settings.service');
const { createDatabaseService } = require('../app/main/services/db.service');
const { makeTempDir } = require('./helpers');

test('chunkText agrupa parrafos cortos y corta los largos por oraciones, con solapamiento', () => {
  assert.deepEqual(chunkText('', { source: 's' }), []);
  const short = chunkText('uno\n\ndos', { source: 'summary' });
  assert.equal(short.length, 1);
  assert.equal(short[0].text, 'uno\n\ndos');
  assert.equal(short[0].source, 'summary');

  // Un bloque largo sin saltos de linea, como devuelve Whisper.
  const sentences = Array.from({ length: 60 }, (_, i) => `Esta es la oracion numero ${i} de la reunion.`);
  const chunks = chunkText(sentences.join(' '), { source: 't', targetSize: 300, overlap: 80 });
  assert.ok(chunks.length > 5);
  chunks.forEach((chunk) => {
    assert.ok(chunk.text.length <= 300, chunk.text.length);
    assert.match(chunk.text, /^Esta es la oracion/);
    assert.match(chunk.text, /reunion\.$/);
  });
  // solapamiento: la ultima oracion de un fragmento abre el siguiente
  const lastOfFirst = chunks[0].text.split('. ').pop();
  assert.ok(chunks[1].text.startsWith(lastOfFirst.replace(/\.$/, '')));
  assert.deepEqual(chunks.map((c) => c.chunkIndex), chunks.map((_, i) => i));

  // sin puntuacion: corta entre palabras; una "palabra" gigante se corta igual
  const words = chunkText(Array(400).fill('palabra').join(' '), { source: 't', targetSize: 100 });
  assert.ok(words.every((c) => c.text.length <= 100 && !/^\S*alabra\b.*\bpa$/.test(c.text)));
  assert.ok(chunkText('x'.repeat(250), { source: 't', targetSize: 100 }).every((c) => c.text.length <= 100));
});

test('cleanIndexableText quita cabeceras, marcas de parte y el bloque ```markdown', () => {
  const transcript = '# Transcripcion\r\n\r\nSesion: planning\r\n\r\n[Parte 1/2]\r\nHola.\r\n\r\n[Parte 2/2]\r\nChao.';
  const cleaned = cleanIndexableText(transcript);
  assert.doesNotMatch(cleaned, /Transcripcion|Sesion:|\[Parte/);
  assert.match(cleaned, /^Hola\.\s+Chao\.$/);
  const summary = '# Resumen\r\n\r\n```markdown\r\n## Acuerdos\r\n- uno\r\n```\r\n';
  assert.equal(cleanIndexableText(summary), '## Acuerdos\n- uno');
  // un bloque de codigo real dentro del texto no se toca
  assert.equal(stripWrappingCodeFence('## A\n```py\nx\n```\n'), '## A\n```py\nx\n```\n');
});

test('parseRange interpreta cabeceras Range validas e invalidas', () => {
  assert.deepEqual(parseRange('bytes=0-99', 1000), { start: 0, end: 99 });
  assert.deepEqual(parseRange('bytes=500-', 1000), { start: 500, end: 999 });
  assert.deepEqual(parseRange('bytes=-100', 1000), { start: 900, end: 999 });
  assert.deepEqual(parseRange('bytes=900-5000', 1000), { start: 900, end: 999 });
  assert.equal(parseRange('bytes=1000-', 1000), null);
  assert.equal(parseRange('bytes=50-10', 1000), null);
  assert.equal(parseRange('items=0-1', 1000), null);
});

test('redactSecrets oculta API keys en los logs', () => {
  const line = redactSecrets('Authorization: Bearer sk-proj-abcdefghijklmnop y key sk-ant-api03-zzzzzzzzzzzz');
  assert.ok(!line.includes('abcdefghijklmnop'));
  assert.ok(!line.includes('zzzzzzzzzzzz'));
  assert.match(line, /REDACTED/);
});

test('la configuracion solo acepta OpenAI para transcripcion y resumen', () => {
  const base = {
    outputDir: 'C:/x', language: 'es',
    transcriptionProvider: 'openai', transcriptionModel: 'whisper-1',
    summaryProvider: 'openai', summaryModel: 'gpt-4o-mini',
    chatProvider: 'anthropic',
  };
  assert.doesNotThrow(() => validateSettingsPayload(base));
  assert.throws(() => validateSettingsPayload({ ...base, transcriptionProvider: 'ollama' }), /transcripcion no soportado/);
  assert.throws(() => validateSettingsPayload({ ...base, summaryProvider: 'anthropic' }), /resumen no soportado/);
});

test('la base de datos se guarda sin dejar temporales y sobrevive a recargas', async () => {
  const dir = makeTempDir();
  const first = await createDatabaseService({ dataDirPath: dir });
  first.db.run("INSERT INTO settings (provider, output_dir, transcription_model, summary_model, created_at, updated_at) VALUES ('openai','x','w','s','t','t')");
  first.save();
  assert.ok(!fs.existsSync(path.join(dir, 'app.db.tmp')));

  const second = await createDatabaseService({ dataDirPath: dir });
  const result = second.db.exec('SELECT COUNT(*) FROM settings');
  assert.equal(result[0].values[0][0], 1);
});
