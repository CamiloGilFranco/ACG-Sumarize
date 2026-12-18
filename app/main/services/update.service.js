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

  // La revision automatica al abrir la app falla de forma silenciosa (sin internet, repositorio
  // privado o sin releases): no es algo que el usuario pidio ni puede resolver, asi que solo se
  // registra en el log. Los errores solo se muestran si el usuario inicio la descarga.
  let userInitiated = false;

  autoUpdater.on('error', (error) => {
    console.error('Auto-update error:', error?.message || error);
    if (!userInitiated) {
      return;
    }
    userInitiated = false;
    emitEvent('update:error', {
      message: 'No se pudo descargar la actualizacion. Revisa tu conexion e intentalo mas tarde.',
    });
  });

  return {
    checkForUpdates: () => autoUpdater.checkForUpdates(),
    downloadUpdate: () => {
      userInitiated = true;
      return autoUpdater.downloadUpdate();
    },
    installUpdate: () => {
      if (typeof isSessionRecording === 'function' && isSessionRecording()) {
        throw new Error('No se puede instalar la actualización mientras hay una grabación en curso.');
      }
      if (typeof options.onBeforeInstall === 'function') {
        options.onBeforeInstall();
      }
      autoUpdater.quitAndInstall(false, true);
    },
  };
}

module.exports = {
  createUpdateService,
};
