const fs = require('fs');
const path = require('path');
const util = require('util');

// Log a archivo para poder diagnosticar fallos en la version instalada, donde no hay consola.
// Queda en %APPDATA%/adcagi-resume/logs/main.log; al pasar de MAX_BYTES se rota a main.old.log.
const MAX_BYTES = 5 * 1024 * 1024;

let logFilePath = null;

// Nunca escribir API keys en el log, aunque aparezcan dentro de un mensaje de error.
function redactSecrets(text) {
  return text
    .replace(/(Bearer\s+)[A-Za-z0-9._\-]{8,}/g, '$1[REDACTED]')
    .replace(/\b(sk-(?:ant-)?[A-Za-z0-9_\-]{6})[A-Za-z0-9_\-]+/g, '$1…[REDACTED]');
}

function rotateIfNeeded() {
  try {
    if (fs.statSync(logFilePath).size > MAX_BYTES) {
      fs.renameSync(logFilePath, logFilePath.replace(/\.log$/, '.old.log'));
    }
  } catch (_error) {
    // el archivo aun no existe
  }
}

function write(level, args) {
  if (!logFilePath) return;
  const message = args
    .map((arg) => (typeof arg === 'string' ? arg : util.inspect(arg, { depth: 4, breakLength: Infinity })))
    .join(' ');
  const line = `${new Date().toISOString()} [${level}] ${redactSecrets(message)}\n`;
  try {
    rotateIfNeeded();
    fs.appendFileSync(logFilePath, line, 'utf-8');
  } catch (_error) {
    // si no se puede escribir el log, no se debe romper la app
  }
}

// Redirige console.* del proceso principal tambien al archivo y registra los errores no capturados.
function initFileLogging(logsDir) {
  fs.mkdirSync(logsDir, { recursive: true });
  logFilePath = path.join(logsDir, 'main.log');

  const original = { log: console.log, info: console.info, warn: console.warn, error: console.error };
  console.log = (...args) => { original.log(...args); write('info', args); };
  console.info = (...args) => { original.info(...args); write('info', args); };
  console.warn = (...args) => { original.warn(...args); write('warn', args); };
  console.error = (...args) => { original.error(...args); write('error', args); };

  process.on('uncaughtException', (error) => write('fatal', ['uncaughtException', error]));
  process.on('unhandledRejection', (reason) => write('error', ['unhandledRejection', reason]));

  return logFilePath;
}

module.exports = {
  initFileLogging,
  redactSecrets,
};
