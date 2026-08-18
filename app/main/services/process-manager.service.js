const { spawn } = require('child_process');
const path = require('path');
const ffmpegStatic = require('ffmpeg-static');

function runCommand(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: options.cwd,
      windowsHide: true,
    });

    let stdout = '';
    let stderr = '';

    if (typeof options.stdin === 'string') {
      child.stdin.write(options.stdin);
      child.stdin.end();
    }

    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
    });

    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });

    child.on('error', (error) => reject(error));
    child.on('close', (code) => {
      if (code !== 0) {
        reject(new Error(stderr || `Command failed with code ${code}`));
        return;
      }
      resolve({ stdout, stderr });
    });
  });
}

function runStreamingCommand(command, args, options = {}) {
  const onEvent = options.onEvent || (() => {});
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: options.cwd,
      windowsHide: true,
    });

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

    if (typeof options.stdin === 'string') {
      child.stdin.write(options.stdin);
      child.stdin.end();
    }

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

    child.on('error', (error) => settleReject(error));
    child.on('close', (code) => {
      if (settled) return;
      if (code !== 0) {
        settleReject(new Error(stderr || `Command failed with code ${code}`));
        return;
      }
      settleResolve();
    });
  });
}

function createProcessManagerService(options = {}) {
  const projectRoot = options.projectRoot;
  const pythonExecutable = options.pythonExecutable || 'python';
  const pythonMainPath = path.join(projectRoot, 'python', 'main.py');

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
        '--transcription-api-key',
        payload.transcriptionApiKey || '',
        '--transcription-base-url',
        payload.transcriptionBaseUrl || '',
        '--transcription-model',
        payload.transcriptionModel || 'whisper-1',
        '--summary-provider',
        payload.summaryProvider || 'openai',
        '--summary-api-key',
        payload.summaryApiKey || '',
        '--summary-base-url',
        payload.summaryBaseUrl || '',
        '--summary-model',
        payload.summaryModel || 'gpt-4o-mini',
        '--summary-context',
        payload.summaryContext || '',
        '--ffmpeg-path',
        payload.ffmpegPath || ffmpegStatic || '',
      ];

      const result = await runCommand(pythonExecutable, args, { cwd: projectRoot });
      const output = result.stdout.trim();
      if (!output) {
        throw new Error('Python worker returned empty output');
      }

      const lines = output.split(/\r?\n/).filter(Boolean);
      const lastLine = lines[lines.length - 1];
      return JSON.parse(lastLine);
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
        '--embeddings-api-key',
        payload.embeddingsApiKey || '',
        '--embeddings-base-url',
        payload.embeddingsBaseUrl || '',
        '--embeddings-model',
        payload.embeddingsModel || '',
      ];

      const result = await runCommand(pythonExecutable, args, {
        cwd: projectRoot,
        stdin: JSON.stringify({ texts: payload.texts || [] }),
      });
      const output = result.stdout.trim();
      if (!output) {
        throw new Error('Python worker returned empty output');
      }

      const lines = output.split(/\r?\n/).filter(Boolean);
      const lastLine = lines[lines.length - 1];
      return JSON.parse(lastLine);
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
        '--chat-api-key',
        payload.apiKey || '',
        '--chat-base-url',
        payload.baseUrl || '',
        '--chat-model',
        payload.model || '',
      ];

      return runStreamingCommand(pythonExecutable, args, {
        cwd: projectRoot,
        stdin: JSON.stringify({
          question: payload.question || '',
          context: payload.context || [],
          history: payload.history || [],
        }),
        onEvent,
      });
    },
  };
}

module.exports = {
  createProcessManagerService,
};
