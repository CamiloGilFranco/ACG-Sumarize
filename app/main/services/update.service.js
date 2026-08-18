const { autoUpdater } = require('electron-updater');

function createUpdateService(options = {}) {
  const emit = options.emit;
  const isSessionRecording = options.isSessionRecording;

  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = false;

  const emitEvent = (channel, payload) => {
    if (typeof emit === 'function') {
      emit(channel, payload);
    }
  };

  autoUpdater.on('update-available', (info) => {
    emitEvent('update:available', { version: info?.version });
  });

  autoUpdater.on('download-progress', (progress) => {
    emitEvent('update:downloadProgress', {
      percent: progress?.percent || 0,
      bytesPerSecond: progress?.bytesPerSecond,
      transferred: progress?.transferred,
      total: progress?.total,
    });
  });

  autoUpdater.on('update-downloaded', (info) => {
    emitEvent('update:downloaded', { version: info?.version });
  });

  autoUpdater.on('error', (error) => {
    emitEvent('update:error', { message: String(error?.message || error) });
  });

  return {
    checkForUpdates: () => autoUpdater.checkForUpdates(),
    downloadUpdate: () => autoUpdater.downloadUpdate(),
    installUpdate: () => {
      if (typeof isSessionRecording === 'function' && isSessionRecording()) {
        throw new Error('No se puede instalar la actualización mientras hay una grabación en curso.');
      }
      autoUpdater.quitAndInstall(false, true);
    },
  };
}

module.exports = {
  createUpdateService,
};
