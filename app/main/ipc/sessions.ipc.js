const { shell } = require('electron');

function registerSessionsIpc(ipcMain, services) {
  const sessionsService = services?.sessions;

  if (!ipcMain || !sessionsService) {
    throw new Error('registerSessionsIpc requires ipcMain and sessions service');
  }

  ipcMain.handle('sessions:list', async () => sessionsService.list());
  ipcMain.handle('sessions:create', async (_event, payload) => sessionsService.create(payload));
  ipcMain.handle('sessions:startRecording', async (_event, payload) => {
    return sessionsService.startRecording(payload?.sessionId);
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
  ipcMain.handle('sessions:openPath', async (_event, payload) => {
    const targetPath = payload?.targetPath;
    if (!targetPath) {
      throw new Error('targetPath requerido');
    }
    const result = await shell.openPath(targetPath);
    return { ok: result === '', message: result };
  });
}

module.exports = {
  registerSessionsIpc,
};
