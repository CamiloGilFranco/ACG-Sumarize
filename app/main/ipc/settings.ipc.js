const { app, dialog, BrowserWindow } = require('electron');

function registerSettingsIpc(ipcMain, services) {
  const settingsService = services?.settings;

  if (!ipcMain || !settingsService) {
    throw new Error('registerSettingsIpc requires ipcMain and settings service');
  }

  ipcMain.handle('settings:get', async () => {
    const settings = settingsService.get();
    return settings ? { ...settings, version: app.getVersion() } : null;
  });
  ipcMain.handle('settings:getDefaults', async () => settingsService.getDefaults());
  ipcMain.handle('settings:save', async (_event, payload) => settingsService.save(payload));
  ipcMain.handle('settings:testProvider', async (_event, payload) => settingsService.testProvider(payload));
  ipcMain.handle('settings:pickOutputDir', async (_event, payload) => {
    const focusedWindow = BrowserWindow.getFocusedWindow() || undefined;
    const result = await dialog.showOpenDialog(focusedWindow, {
      properties: ['openDirectory', 'createDirectory'],
      defaultPath: payload?.currentPath || undefined,
    });

    if (result.canceled || !result.filePaths?.length) {
      return null;
    }

    return { path: result.filePaths[0] };
  });
}

module.exports = {
  registerSettingsIpc,
};
