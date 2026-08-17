const { contextBridge, ipcRenderer } = require('electron');

const api = {
  ping: () => ipcRenderer.invoke('app:ping'),
  settings: {
    get: () => ipcRenderer.invoke('settings:get'),
    getDefaults: () => ipcRenderer.invoke('settings:getDefaults'),
    save: (payload) => ipcRenderer.invoke('settings:save', payload),
    testProvider: (payload) => ipcRenderer.invoke('settings:testProvider', payload),
    pickOutputDir: (payload) => ipcRenderer.invoke('settings:pickOutputDir', payload),
  },
  sessions: {
    list: () => ipcRenderer.invoke('sessions:list'),
    create: (payload) => ipcRenderer.invoke('sessions:create', payload),
    createFromResource: (payload) => ipcRenderer.invoke('sessions:createFromResource', payload),
    startRecording: (sessionId) => ipcRenderer.invoke('sessions:startRecording', { sessionId }),
    pauseRecording: (sessionId) => ipcRenderer.invoke('sessions:pauseRecording', { sessionId }),
    resumeRecording: (sessionId) => ipcRenderer.invoke('sessions:resumeRecording', { sessionId }),
    stopRecording: (sessionId) => ipcRenderer.invoke('sessions:stopRecording', { sessionId }),
    getById: (sessionId) => ipcRenderer.invoke('sessions:getById', { sessionId }),
    saveAudio: (payload) => ipcRenderer.invoke('sessions:saveAudio', payload),
    retryProcessing: (sessionId) => ipcRenderer.invoke('sessions:retryProcessing', { sessionId }),
    delete: (sessionId) => ipcRenderer.invoke('sessions:delete', { sessionId }),
    cancel: (sessionId) => ipcRenderer.invoke('sessions:cancel', { sessionId }),
    openPath: (targetPath) => ipcRenderer.invoke('sessions:openPath', { targetPath }),
    readTextFile: (targetPath) => ipcRenderer.invoke('sessions:readTextFile', { targetPath }),
    readAudioDataUrl: (targetPath) => ipcRenderer.invoke('sessions:readAudioDataUrl', { targetPath }),
  },
  resources: {
    pickFile: () => ipcRenderer.invoke('resources:pickFile'),
  },
  chat: {
    ask: (payload) => ipcRenderer.invoke('chat:ask', payload),
    reindexSession: (payload) => ipcRenderer.invoke('chat:reindexSession', payload),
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
    onSessionEmbeddingsStatusChanged: (handler) => {
      const listener = (_event, payload) => handler(payload);
      ipcRenderer.on('session:embeddingsStatusChanged', listener);
      return () => ipcRenderer.removeListener('session:embeddingsStatusChanged', listener);
    },
    onSettingsEmbeddingsModelChanged: (handler) => {
      const listener = (_event, payload) => handler(payload);
      ipcRenderer.on('settings:embeddingsModelChanged', listener);
      return () => ipcRenderer.removeListener('settings:embeddingsModelChanged', listener);
    },
    onChatDelta: (handler) => {
      const listener = (_event, payload) => handler(payload);
      ipcRenderer.on('chat:delta', listener);
      return () => ipcRenderer.removeListener('chat:delta', listener);
    },
    onChatSources: (handler) => {
      const listener = (_event, payload) => handler(payload);
      ipcRenderer.on('chat:sources', listener);
      return () => ipcRenderer.removeListener('chat:sources', listener);
    },
    onChatDone: (handler) => {
      const listener = (_event, payload) => handler(payload);
      ipcRenderer.on('chat:done', listener);
      return () => ipcRenderer.removeListener('chat:done', listener);
    },
    onChatError: (handler) => {
      const listener = (_event, payload) => handler(payload);
      ipcRenderer.on('chat:error', listener);
      return () => ipcRenderer.removeListener('chat:error', listener);
    },
  },
};

contextBridge.exposeInMainWorld('api', api);
