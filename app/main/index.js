const { app, BrowserWindow, ipcMain, desktopCapturer, session, dialog, shell } = require('electron');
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
const { initFileLogging } = require('./utils/logger');
const { RENDERER_ORIGIN, registerAppSchemeAsPrivileged, handleAppProtocol } = require('./app-protocol');

const isDev = !app.isPackaged;
// ADCAGI_USE_DIST=1 permite probar en desarrollo la interfaz compilada, tal como se ve instalada.
const useDevServer = isDev && !process.env.ADCAGI_USE_DIST;
const DEV_SERVER_URL = 'http://localhost:5180';

// La app se llamaba "Adcagi Resume" y sus datos (base de datos, sesiones, API keys, indice del chat,
// logs) viven en %APPDATA%\adcagi-resume. Se fija esa carpeta explicitamente para que un cambio de
// nombre o de productName nunca haga que la app arranque vacia, como si fuera otra instalacion.
// Debe ir antes de cualquier uso de app.getPath('userData').
app.setPath('userData', path.join(app.getPath('appData'), 'adcagi-resume'));
const logFilePath = initFileLogging(path.join(app.getPath('userData'), 'logs'));

// Dos instancias abiertas escribirian la misma base de datos (sql.js la vuelca completa en cada
// cambio) y se pisarian los datos. La segunda instancia solo enfoca la ventana existente.
const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    const [win] = BrowserWindow.getAllWindows();
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });
}

registerAppSchemeAsPrivileged();
console.info(`Starting Mayrilo Recall ${app.getVersion()} (packaged: ${app.isPackaged})`);

let databaseService;
let sessionsServiceRef;
let processManagerRef;
let isQuittingForUpdate = false;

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

// Cerrar la ventana mientras se graba o procesa corta ese trabajo. El audio ya grabado queda en
// disco y la sesion se recupera como 'error' al volver a abrir, pero se pide confirmacion igual.
function confirmCloseWithActiveWork(win, event) {
  if (isQuittingForUpdate || !sessionsServiceRef) return;
  let active;
  try {
    active = sessionsServiceRef.hasActiveWork();
  } catch (_error) {
    return;
  }
  if (!active.recording && !active.processing) return;

  const detail = active.recording
    ? 'Hay una grabacion en curso. Si cierras ahora, la grabacion se detiene; el audio grabado hasta este momento se conserva y podras procesarlo al volver a abrir la app.'
    : 'Hay una sesion procesandose. Si cierras ahora, el procesamiento se interrumpe y tendras que reintentarlo al volver a abrir la app.';
  const choice = dialog.showMessageBoxSync(win, {
    type: 'warning',
    buttons: ['Seguir en la app', 'Cerrar de todas formas'],
    defaultId: 0,
    cancelId: 0,
    title: 'Mayrilo Recall',
    message: active.recording ? 'Grabacion en curso' : 'Procesamiento en curso',
    detail,
  });
  if (choice === 0) {
    event.preventDefault();
  }
}

function createMainWindow() {
  const mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 1024,
    minHeight: 700,
    title: 'Mayrilo Recall',
    // En la version instalada Windows toma el icono del .exe (build/icon.ico); este PNG cubre
    // desarrollo y la barra de tareas cuando se ejecuta con "electron .".
    icon: path.join(__dirname, 'assets', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.on('close', (event) => confirmCloseWithActiveWork(mainWindow, event));
  hardenWebContents(mainWindow.webContents);

  if (useDevServer) {
    mainWindow.loadURL(DEV_SERVER_URL);
    mainWindow.webContents.openDevTools({ mode: 'detach' });
    return;
  }

  mainWindow.loadURL(`${RENDERER_ORIGIN}/`);
}

// La ventana solo debe mostrar la propia interfaz. Los enlaces externos (p. ej. dentro de un
// resumen en markdown) se abren en el navegador del sistema en vez de dentro de la app.
function hardenWebContents(webContents) {
  const appOrigin = useDevServer ? new URL(DEV_SERVER_URL).origin : RENDERER_ORIGIN;
  const openExternally = (url) => {
    if (/^https?:\/\//i.test(url)) {
      shell.openExternal(url).catch((error) => console.error('openExternal failed:', error));
    }
  };

  webContents.setWindowOpenHandler(({ url }) => {
    openExternally(url);
    return { action: 'deny' };
  });

  webContents.on('will-navigate', (event, url) => {
    let origin = '';
    try {
      origin = new URL(url).origin;
    } catch (_error) {
      // url invalida: se bloquea
    }
    if (origin !== appOrigin) {
      event.preventDefault();
      openExternally(url);
    }
  });

  webContents.on('render-process-gone', (_event, details) => {
    console.error('Renderer process gone:', details);
  });
  webContents.on('console-message', (event) => {
    if (event.level === 'error') {
      console.error(`[renderer] ${event.message} (${event.sourceId}:${event.lineNumber})`);
    }
  });
}

app.whenReady().then(async () => {
  if (!hasSingleInstanceLock) return;

  handleAppProtocol({
    rendererDistDir: path.join(__dirname, '..', 'renderer', 'dist'),
    getSessionsService: () => sessionsServiceRef,
  });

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
  processManagerRef = processManager;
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
  sessionsServiceRef = sessionsService;
  const recovered = sessionsService.recoverInterruptedSessions();
  if (recovered) {
    console.warn(`Recovered ${recovered} session(s) interrupted by a previous shutdown`);
  }

  const updateService = createUpdateService({
    emit: emitToRenderer,
    isSessionRecording: () => sessionsService.hasActiveWork().recording,
    onBeforeInstall: () => {
      isQuittingForUpdate = true;
    },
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

  // En segundo plano: reindexa las sesiones indexadas con un troceado anterior del chat.
  ragService.reindexOutdatedSessions().catch((error) => {
    console.error('Background reindex failed:', error);
  });

  if (app.isPackaged) {
    updateService.checkForUpdates().catch((error) => {
      console.error('Update check failed:', error);
    });
  }
}).catch((error) => {
  console.error('Failed to initialize app:', error);
  dialog.showErrorBox(
    'Mayrilo Recall no pudo iniciar',
    `${String(error?.message || error)}\n\nDetalle en el registro: ${logFilePath}`
  );
  app.quit();
});

// Al salir no deben quedar procesos de Python (ni sus ffmpeg) corriendo sin dueno; las sesiones
// que quedaron a medias se recuperan como 'error' en el siguiente arranque.
app.on('will-quit', () => {
  processManagerRef?.cancelAll();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    if (databaseService?.ready) {
      databaseService.close();
    }
    app.quit();
  }
});
