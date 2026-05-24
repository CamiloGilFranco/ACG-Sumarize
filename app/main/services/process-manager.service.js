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

function createProcessManagerService(options = {}) {
  const projectRoot = options.projectRoot;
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
        '--provider',
        payload.provider || 'openai',
        '--audio-path',
        payload.audioPath || '',
        '--source-path',
        payload.sourcePath || payload.audioPath || '',
        '--source-type',
        payload.sourceType || 'audio',
        '--ingestion-mode',
        payload.ingestionMode || 'live_capture',
        '--api-key',
        payload.apiKey || '',
        '--language',
        payload.language || 'es',
        '--transcription-model',
        payload.transcriptionModel || 'whisper-1',
        '--summary-model',
        payload.summaryModel || 'gpt-4o-mini',
        '--summary-context',
        payload.summaryContext || '',
        '--ffmpeg-path',
        payload.ffmpegPath || ffmpegStatic || '',
      ];

      const result = await runCommand('python', args, { cwd: projectRoot });
      const output = result.stdout.trim();
      if (!output) {
        throw new Error('Python worker returned empty output');
      }

      const lines = output.split(/\r?\n/).filter(Boolean);
      const lastLine = lines[lines.length - 1];
      return JSON.parse(lastLine);
    },
  };
}

module.exports = {
  createProcessManagerService,
};
