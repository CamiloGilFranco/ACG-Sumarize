function registerSettingsIpc(ipcMain, services) {
  const settingsService = services?.settings;

  if (!ipcMain || !settingsService) {
    throw new Error('registerSettingsIpc requires ipcMain and settings service');
  }

  ipcMain.handle('settings:get', async () => settingsService.get());
  ipcMain.handle('settings:getDefaults', async () => settingsService.getDefaults());
  ipcMain.handle('settings:save', async (_event, payload) => settingsService.save(payload));
  ipcMain.handle('settings:testProvider', async (_event, payload) => settingsService.testProvider(payload));
}

module.exports = {
  registerSettingsIpc,
};
