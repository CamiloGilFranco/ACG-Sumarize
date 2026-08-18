const { app, BrowserWindow, ipcMain, desktopCapturer, session } = require('electron');
const path = require('path');
const { createDatabaseService } = require('./services/db.service');
const { createSettingsService } = require('./services/settings.service');
const { createSessionsService } = require('./services/sessions.service');
const { createProcessManagerService } = require('./services/process-manager.service');
const { createVectorStoreService } = require('./services/vector-store.service');
const { createRagService } = require('./services/rag.service');
const { createUpdateService } = require('./services/update.service');
const { createKeyStorage } = require('./security/key-storage');
const { registerSettingsIpc } = require('./ipc/settings.ipc');
const { registerSessionsIpc } = require('./ipc/sessions.ipc');
const { registerChatIpc } = require('./ipc/chat.ipc');
const { registerUpdateIpc } = require('./ipc/update.ipc');
const { getProjectRoot, getPythonExecutablePath } = require('./utils/paths');

const isDev = !app.isPackaged;
let databaseService;

function emitToRenderer(channel, payload) {
  const windows = BrowserWindow.getAllWindows();
  windows.forEach((win) => {
    if (!win.isDestroyed()) {
      win.webContents.send(channel, payload);
    }
  });
}

function registerIpcHandlers(services) {
  ipcMain.handle('app:ping', async () => {
    return {
      ok: true,
      message: 'pong',
      timestamp: new Date().toISOString(),
    };
  });

  registerSettingsIpc(ipcMain, services);
  registerSessionsIpc(ipcMain, services);
  registerChatIpc(ipcMain, services);
  registerUpdateIpc(ipcMain, services);
}

function createMainWindow() {
  const mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 1024,
    minHeight: 700,
    title: 'Adcagi Resume',
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  if (isDev) {
    mainWindow.loadURL('http://localhost:5180');
    mainWindow.webContents.openDevTools({ mode: 'detach' });
    return;
  }

  mainWindow.loadFile(path.join(__dirname, '..', 'renderer', 'dist', 'index.html'));
}

app.whenReady().then(async () => {
  session.defaultSession.setDisplayMediaRequestHandler(
    async (_request, callback) => {
      const sources = await desktopCapturer.getSources({
        types: ['screen', 'window'],
        thumbnailSize: { width: 1, height: 1 },
      });
      const selected = sources[0];

      if (!selected) {
        callback({ audio: 'loopback' });
        return;
      }

      callback({
        video: selected,
        audio: 'loopback',
      });
    },
    {}
  );

  const userDataPath = app.getPath('userData');
  const dataDirPath = path.join(userDataPath, 'data');
  const outputDirPath = path.join(userDataPath, 'output', 'sessions');
  const secureDirPath = path.join(userDataPath, 'secure');

  databaseService = await createDatabaseService({ dataDirPath });
  const keyStorage = createKeyStorage({ storePath: path.join(secureDirPath, 'keys.json') });
  const settingsService = createSettingsService({
    db: databaseService.db,
    defaultOutputDir: outputDirPath,
    persist: databaseService.save,
    keyStorage,
    emit: emitToRenderer,
  });
  const processManager = createProcessManagerService({
    projectRoot: getProjectRoot(),
    pythonExecutable: getPythonExecutablePath(),
  });
  const vectorStoreService = await createVectorStoreService({ dataDirPath });
  const ragService = createRagService({
    db: databaseService.db,
    settingsService,
    processManager,
    vectorStore: vectorStoreService,
    persist: databaseService.save,
    emit: emitToRenderer,
  });
  const sessionsService = createSessionsService({
    db: databaseService.db,
    settingsService,
    processManager,
    ragService,
    persist: databaseService.save,
    emit: emitToRenderer,
  });
  const updateService = createUpdateService({
    emit: emitToRenderer,
    isSessionRecording: () => sessionsService.list().some((s) => s.status === 'recording'),
  });

  registerIpcHandlers({
    settings: settingsService,
    sessions: sessionsService,
    rag: ragService,
    update: updateService,
    emitToRenderer,
  });
  createMainWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createMainWindow();
    }
  });

  if (app.isPackaged) {
    updateService.checkForUpdates().catch((error) => {
      console.error('Update check failed:', error);
    });
  }
}).catch((error) => {
  console.error('Failed to initialize app:', error);
  app.quit();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    if (databaseService?.ready) {
      databaseService.close();
    }
    app.quit();
  }
});
