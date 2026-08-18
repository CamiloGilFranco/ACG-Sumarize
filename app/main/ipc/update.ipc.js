function registerUpdateIpc(ipcMain, services) {
  const updateService = services?.update;

  if (!ipcMain || !updateService) {
    throw new Error('registerUpdateIpc requires ipcMain and update service');
  }

  ipcMain.handle('update:download', async () => {
    try {
      await updateService.downloadUpdate();
      return { ok: true };
    } catch (error) {
      return { ok: false, error: String(error.message || error) };
    }
  });

  ipcMain.handle('update:install', async () => {
    try {
      updateService.installUpdate();
      return { ok: true };
    } catch (error) {
      return { ok: false, error: String(error.message || error) };
    }
  });
}

module.exports = {
  registerUpdateIpc,
};
