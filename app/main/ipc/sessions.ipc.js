const { shell, dialog, BrowserWindow } = require('electron');
const fs = require('fs');

const TEXT_KINDS = { transcript: 'transcriptPath', summary: 'summaryPath' };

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
  ipcMain.handle('sessions:appendAudioChunk', async (_event, payload) => {
    return sessionsService.appendAudioChunk(payload?.sessionId, payload);
  });
  ipcMain.handle('sessions:finalizeAudio', async (_event, payload) => {
    return sessionsService.finalizeAudio(payload?.sessionId, payload);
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
  // El renderer solo pide por id de sesion; las rutas reales salen de la base de datos. Antes estos
  // canales aceptaban cualquier ruta, lo que permitia leer o abrir cualquier archivo del disco.
  ipcMain.handle('sessions:openFolder', async (_event, payload) => {
    const session = sessionsService.getById(payload?.sessionId);
    if (!session?.sessionDir) {
      throw new Error('Sesion no encontrada');
    }
    const result = await shell.openPath(session.sessionDir);
    return { ok: result === '', message: result };
  });
  ipcMain.handle('sessions:readText', async (_event, payload) => {
    const session = sessionsService.getById(payload?.sessionId);
    if (!session) {
      throw new Error('Sesion no encontrada');
    }
    const targetPath = TEXT_KINDS[payload?.kind] ? session[TEXT_KINDS[payload.kind]] : null;
    if (!targetPath || !fs.existsSync(targetPath)) {
      return '';
    }
    return fs.readFileSync(targetPath, 'utf-8');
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
