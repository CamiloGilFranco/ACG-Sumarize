const { contextBridge, ipcRenderer } = require('electron');

const api = {
  ping: () => ipcRenderer.invoke('app:ping'),
  settings: {
    get: () => ipcRenderer.invoke('settings:get'),
    getDefaults: () => ipcRenderer.invoke('settings:getDefaults'),
    save: (payload) => ipcRenderer.invoke('settings:save', payload),
    testProvider: (payload) => ipcRenderer.invoke('settings:testProvider', payload),
  },
  sessions: {
    list: () => ipcRenderer.invoke('sessions:list'),
    create: (payload) => ipcRenderer.invoke('sessions:create', payload),
    startRecording: (sessionId) => ipcRenderer.invoke('sessions:startRecording', { sessionId }),
    stopRecording: (sessionId) => ipcRenderer.invoke('sessions:stopRecording', { sessionId }),
    getById: (sessionId) => ipcRenderer.invoke('sessions:getById', { sessionId }),
    saveAudio: (payload) => ipcRenderer.invoke('sessions:saveAudio', payload),
    retryProcessing: (sessionId) => ipcRenderer.invoke('sessions:retryProcessing', { sessionId }),
    delete: (sessionId) => ipcRenderer.invoke('sessions:delete', { sessionId }),
    openPath: (targetPath) => ipcRenderer.invoke('sessions:openPath', { targetPath }),
  },
  events: {
    onSessionRecordingTick: (handler) => {
      const listener = (_event, payload) => handler(payload);
      ipcRenderer.on('session:recordingTick', listener);
      return () => ipcRenderer.removeListener('session:recordingTick', listener);
    },
    onSessionStatusChanged: (handler) => {
      const listener = (_event, payload) => handler(payload);
      ipcRenderer.on('session:statusChanged', listener);
      return () => ipcRenderer.removeListener('session:statusChanged', listener);
    },
    onProcessingCompleted: (handler) => {
      const listener = (_event, payload) => handler(payload);
      ipcRenderer.on('processing:completed', listener);
      return () => ipcRenderer.removeListener('processing:completed', listener);
    },
  },
};

contextBridge.exposeInMainWorld('api', api);
