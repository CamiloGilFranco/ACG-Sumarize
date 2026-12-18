const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const ffmpegStatic = require('ffmpeg-static');

const MINUTE_MS = 60 * 1000;
// El worker manda los textos en lotes de 64 (ver EMBED_BATCH_SIZE en python/main.py), cada uno
// con hasta 2 min de espera: el limite crece con la cantidad de lotes.
function embeddingsTimeoutMs(textCount) {
  const batches = Math.max(1, Math.ceil((textCount || 0) / 64));
  return 3 * MINUTE_MS + batches * 2 * MINUTE_MS;
}
const CHAT_TIMEOUT_MS = 5 * MINUTE_MS;

class ProcessCancelledError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ProcessCancelledError';
    this.cancelled = true;
  }
}

// En Windows, child.kill() solo termina python.exe y deja vivos a sus hijos (ffmpeg). taskkill /T
// termina el arbol completo.
function killProcessTree(child) {
  if (!child || child.exitCode !== null || child.killed) return;
  if (process.platform === 'win32' && child.pid) {
    try {
      spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true });
      return;
    } catch (_error) {
      // si taskkill no esta disponible, se cae al kill normal
    }
  }
  child.kill('SIGKILL');
}

function formatMinutes(ms) {
  return Math.round(ms / MINUTE_MS);
}

// Tiempo maximo para transcribir + resumir. El worker manda el audio a OpenAI en trozos de 10 min
// (hasta 4 min por trozo) y luego pide el resumen, que con un modelo razonador puede tardar varios
// minutos (hasta 15 por peticion, ver OPENAI_SUMMARY_TIMEOUT_SECONDS en python/main.py), asi que el
// limite crece con la duracion. Si no se conoce la duracion (recursos subidos), se estima con el
// tamano del archivo; para video sobreestima, lo cual es preferible a cortar un proceso valido.
function postProcessingTimeoutMs(payload) {
  let durationSeconds = Number(payload.durationSeconds) || 0;
  if (!durationSeconds) {
    try {
      const sizeBytes = fs.statSync(payload.sourcePath || payload.audioPath).size;
      // ~4 KB/s es un audio opus de 32 kbps: una cota alta de la duracion para los formatos comunes.
      durationSeconds = sizeBytes / 4000;
    } catch (_error) {
      durationSeconds = 60 * 60;
    }
  }
  const estimateMs = 25 * MINUTE_MS + (durationSeconds * 1000) / 2;
  return Math.min(Math.max(estimateMs, 30 * MINUTE_MS), 6 * 60 * MINUTE_MS);
}

function spawnTracked(command, args, options, jobs) {
  const child = spawn(command, args, {
    cwd: options.cwd,
    env: { ...process.env, ...(options.env || {}) },
    windowsHide: true,
  });

  const job = { child, cancelReason: null };
  if (options.jobKey) {
    // Una sola ejecucion por clave: si se reintenta, la anterior ya no sirve.
    const previous = jobs.get(options.jobKey);
    if (previous) {
      previous.cancelReason = 'Reemplazado por una nueva ejecucion.';
      killProcessTree(previous.child);
    }
    jobs.set(options.jobKey, job);
  }

  const release = () => {
    if (options.jobKey && jobs.get(options.jobKey) === job) {
      jobs.delete(options.jobKey);
    }
  };

  let timer = null;
  if (options.timeoutMs) {
    timer = setTimeout(() => {
      job.cancelReason = `El proceso excedio el tiempo maximo (${formatMinutes(options.timeoutMs)} min) y se cancelo.`;
      killProcessTree(child);
    }, options.timeoutMs);
  }

  const cleanup = () => {
    if (timer) clearTimeout(timer);
    release();
  };

  if (typeof options.stdin === 'string') {
    child.stdin.on('error', () => {});
    child.stdin.write(options.stdin);
    child.stdin.end();
  }

  return { child, job, cleanup };
}

function runCommand(command, args, options, jobs) {
  return new Promise((resolve, reject) => {
    const { child, job, cleanup } = spawnTracked(command, args, options, jobs);

    let stdout = '';
    let stderr = '';

    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
    });

    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });

    child.on('error', (error) => {
      cleanup();
      reject(error);
    });
    child.on('close', (code) => {
      cleanup();
      if (job.cancelReason) {
        reject(new ProcessCancelledError(job.cancelReason));
        return;
      }
      if (code !== 0) {
        // El worker reporta sus errores como {"error": "..."} en stdout antes de salir con codigo 1.
        let workerError = '';
        try {
          workerError = parseLastJsonLine(stdout)?.error || '';
        } catch (_error) {
          // stdout no trae JSON: usar stderr
        }
        reject(new Error(workerError || stderr || `Command failed with code ${code}`));
        return;
      }
      resolve({ stdout, stderr });
    });
  });
}

function runStreamingCommand(command, args, options, jobs) {
  const onEvent = options.onEvent || (() => {});
  return new Promise((resolve, reject) => {
    const { child, job, cleanup } = spawnTracked(command, args, options, jobs);

    let buffer = '';
    let stderr = '';
    let settled = false;

    const settleResolve = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    const settleReject = (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    };

    child.stdout.on('data', (chunk) => {
      buffer += chunk.toString('utf-8');
      let newlineIndex;
      while ((newlineIndex = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, newlineIndex).trim();
        buffer = buffer.slice(newlineIndex + 1);
        if (!line) continue;

        let event;
        try {
          event = JSON.parse(line);
        } catch (_error) {
          continue;
        }

        onEvent(event);
        if (event.type === 'done') {
          settleResolve();
        } else if (event.type === 'error') {
          settleReject(new Error(event.message || 'Error en streaming'));
        }
      }
    });

    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });

    child.on('error', (error) => {
      cleanup();
      settleReject(error);
    });
    child.on('close', (code) => {
      cleanup();
      if (job.cancelReason) {
        settleReject(new ProcessCancelledError(job.cancelReason));
        return;
      }
      if (code !== 0) {
        settleReject(new Error(stderr || `Command failed with code ${code}`));
        return;
      }
      settleResolve();
    });
  });
}

function parseLastJsonLine(stdout) {
  const output = stdout.trim();
  if (!output) {
    throw new Error('Python worker returned empty output');
  }
  const lines = output.split(/\r?\n/).filter(Boolean);
  return JSON.parse(lines[lines.length - 1]);
}

function createProcessManagerService(options = {}) {
  const projectRoot = options.projectRoot;
  const pythonExecutable = options.pythonExecutable || 'python';
  const pythonMainPath = path.join(projectRoot, 'python', 'main.py');
  const jobs = new Map();

  return {
    async runPostProcessing(payload) {
      const args = [
        pythonMainPath,
        '--task',
        'postprocess',
        '--session-dir',
        payload.sessionDir,
        '--session-name',
        payload.sessionName,
        '--audio-path',
        payload.audioPath || '',
        '--source-path',
        payload.sourcePath || payload.audioPath || '',
        '--source-type',
        payload.sourceType || 'audio',
        '--ingestion-mode',
        payload.ingestionMode || 'live_capture',
        '--language',
        payload.language || 'es',
        '--transcription-provider',
        payload.transcriptionProvider || 'openai',
        '--transcription-base-url',
        payload.transcriptionBaseUrl || '',
        '--transcription-model',
        payload.transcriptionModel || 'whisper-1',
        '--summary-provider',
        payload.summaryProvider || 'openai',
        '--summary-base-url',
        payload.summaryBaseUrl || '',
        '--summary-model',
        payload.summaryModel || 'gpt-4o-mini',
        '--summary-context',
        payload.summaryContext || '',
        '--ffmpeg-path',
        payload.ffmpegPath || ffmpegStatic || '',
      ];

      const result = await runCommand(
        pythonExecutable,
        args,
        {
          cwd: projectRoot,
          env: {
            ADCAGI_TRANSCRIPTION_API_KEY: payload.transcriptionApiKey || '',
            ADCAGI_SUMMARY_API_KEY: payload.summaryApiKey || '',
          },
          timeoutMs: postProcessingTimeoutMs(payload),
          jobKey: payload.sessionId ? `postprocess:${payload.sessionId}` : null,
        },
        jobs
      );
      return parseLastJsonLine(result.stdout);
    },

    async runEmbeddings(payload) {
      const args = [
        pythonMainPath,
        '--task',
        'embed',
        '--session-dir',
        payload.sessionDir || projectRoot,
        '--session-name',
        payload.sessionName || 'embeddings',
        '--embeddings-provider',
        payload.embeddingsProvider || '',
        '--embeddings-base-url',
        payload.embeddingsBaseUrl || '',
        '--embeddings-model',
        payload.embeddingsModel || '',
      ];

      const result = await runCommand(
        pythonExecutable,
        args,
        {
          cwd: projectRoot,
          env: { ADCAGI_EMBEDDINGS_API_KEY: payload.embeddingsApiKey || '' },
          stdin: JSON.stringify({ texts: payload.texts || [] }),
          timeoutMs: embeddingsTimeoutMs((payload.texts || []).length),
          jobKey: payload.sessionId ? `embed:${payload.sessionId}` : null,
        },
        jobs
      );
      return parseLastJsonLine(result.stdout);
    },

    runChatStream(payload, onEvent) {
      const args = [
        '-u',
        pythonMainPath,
        '--task',
        'chat-stream',
        '--session-dir',
        projectRoot,
        '--session-name',
        'chat',
        '--chat-provider',
        payload.provider || '',
        '--chat-base-url',
        payload.baseUrl || '',
        '--chat-model',
        payload.model || '',
      ];

      return runStreamingCommand(
        pythonExecutable,
        args,
        {
          cwd: projectRoot,
          env: { ADCAGI_CHAT_API_KEY: payload.apiKey || '' },
          stdin: JSON.stringify({
            question: payload.question || '',
            context: payload.context || [],
            sessions: payload.sessions || [],
            today: payload.today || '',
            history: payload.history || [],
          }),
          timeoutMs: CHAT_TIMEOUT_MS,
          jobKey: payload.jobKey || null,
          onEvent,
        },
        jobs
      );
    },

    // Detiene cualquier proceso de Python asociado a la sesion (procesamiento o indexado), p. ej.
    // cuando el usuario borra o cancela la sesion mientras se procesa.
    cancelSession(sessionId, reason = 'Cancelado por el usuario.') {
      let cancelled = 0;
      [`postprocess:${sessionId}`, `embed:${sessionId}`].forEach((key) => {
        const job = jobs.get(key);
        if (job) {
          job.cancelReason = reason;
          killProcessTree(job.child);
          cancelled += 1;
        }
      });
      return cancelled;
    },

    cancelJob(jobKey, reason = 'Cancelado por el usuario.') {
      const job = jobs.get(jobKey);
      if (!job) return false;
      job.cancelReason = reason;
      killProcessTree(job.child);
      return true;
    },

    cancelAll(reason = 'La aplicacion se cerro.') {
      jobs.forEach((job) => {
        job.cancelReason = reason;
        killProcessTree(job.child);
      });
    },
  };
}

module.exports = {
  createProcessManagerService,
  ProcessCancelledError,
};
