const { shell, dialog, BrowserWindow } = require('electron');
const fs = require('fs');

function registerSessionsIpc(ipcMain, services) {
  const sessionsService = services?.sessions;

  if (!ipcMain || !sessionsService) {
    throw new Error('registerSessionsIpc requires ipcMain and sessions service');
  }

  ipcMain.handle('sessions:list', async () => sessionsService.list());
  ipcMain.handle('sessions:create', async (_event, payload) => sessionsService.create(payload));
  ipcMain.handle('sessions:createFromResource', async (_event, payload) => {
    return sessionsService.createFromResource(payload);
  });
  ipcMain.handle('sessions:startRecording', async (_event, payload) => {
    return sessionsService.startRecording(payload?.sessionId);
  });
  ipcMain.handle('sessions:pauseRecording', async (_event, payload) => {
    return sessionsService.pauseRecording(payload?.sessionId);
  });
  ipcMain.handle('sessions:resumeRecording', async (_event, payload) => {
    return sessionsService.resumeRecording(payload?.sessionId);
  });
  ipcMain.handle('sessions:stopRecording', async (_event, payload) => {
    return sessionsService.stopRecording(payload?.sessionId);
  });
  ipcMain.handle('sessions:getById', async (_event, payload) => {
    return sessionsService.getById(payload?.sessionId);
  });
  ipcMain.handle('sessions:saveAudio', async (_event, payload) => {
    return sessionsService.saveAudio(payload?.sessionId, payload);
  });
  ipcMain.handle('sessions:retryProcessing', async (_event, payload) => {
    return sessionsService.retryProcessing(payload?.sessionId);
  });
  ipcMain.handle('sessions:delete', async (_event, payload) => {
    return sessionsService.deleteSession(payload?.sessionId);
  });
  ipcMain.handle('sessions:cancel', async (_event, payload) => {
    return sessionsService.cancelSession(payload?.sessionId);
  });
  ipcMain.handle('sessions:openPath', async (_event, payload) => {
    const targetPath = payload?.targetPath;
    if (!targetPath) {
      throw new Error('targetPath requerido');
    }
    const result = await shell.openPath(targetPath);
    return { ok: result === '', message: result };
  });
  ipcMain.handle('sessions:readTextFile', async (_event, payload) => {
    const targetPath = payload?.targetPath;
    if (!targetPath) {
      throw new Error('targetPath requerido');
    }
    return fs.readFileSync(targetPath, 'utf-8');
  });
  ipcMain.handle('sessions:readAudioDataUrl', async (_event, payload) => {
    const targetPath = payload?.targetPath;
    if (!targetPath) {
      throw new Error('targetPath requerido');
    }
    const buffer = fs.readFileSync(targetPath);
    const extension = (targetPath.split('.').pop() || 'webm').toLowerCase();
    const mimeType = extension === 'ogg' ? 'audio/ogg' : extension === 'mp3' ? 'audio/mpeg' : 'audio/webm';
    return `data:${mimeType};base64,${buffer.toString('base64')}`;
  });
  ipcMain.handle('resources:pickFile', async () => {
    const focusedWindow = BrowserWindow.getFocusedWindow() || undefined;
    const result = await dialog.showOpenDialog(focusedWindow, {
      properties: ['openFile'],
      filters: [
        { name: 'Audio y video', extensions: ['mp3', 'wav', 'm4a', 'ogg', 'webm', 'flac', 'mp4', 'mkv', 'mov'] },
      ],
    });

    if (result.canceled || !result.filePaths?.length) {
      return null;
    }

    const selectedPath = result.filePaths[0];
    return {
      path: selectedPath,
      name: selectedPath.split(/[/\\]/).pop() || selectedPath,
    };
  });
}

module.exports = {
  registerSessionsIpc,
};
