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
    appendAudioChunk: (payload) => ipcRenderer.invoke('sessions:appendAudioChunk', payload),
    finalizeAudio: (payload) => ipcRenderer.invoke('sessions:finalizeAudio', payload),
    retryProcessing: (sessionId) => ipcRenderer.invoke('sessions:retryProcessing', { sessionId }),
    delete: (sessionId) => ipcRenderer.invoke('sessions:delete', { sessionId }),
    cancel: (sessionId) => ipcRenderer.invoke('sessions:cancel', { sessionId }),
    openFolder: (sessionId) => ipcRenderer.invoke('sessions:openFolder', { sessionId }),
    readText: (sessionId, kind) => ipcRenderer.invoke('sessions:readText', { sessionId, kind }),
  },
  resources: {
    pickFile: () => ipcRenderer.invoke('resources:pickFile'),
  },
  chat: {
    ask: (payload) => ipcRenderer.invoke('chat:ask', payload),
    reindexSession: (payload) => ipcRenderer.invoke('chat:reindexSession', payload),
    cancel: (payload) => ipcRenderer.invoke('chat:cancel', payload),
    indexAll: () => ipcRenderer.invoke('chat:indexAll'),
  },
  update: {
    download: () => ipcRenderer.invoke('update:download'),
    install: () => ipcRenderer.invoke('update:install'),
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
    onUpdateAvailable: (handler) => {
      const listener = (_event, payload) => handler(payload);
      ipcRenderer.on('update:available', listener);
      return () => ipcRenderer.removeListener('update:available', listener);
    },
    onUpdateDownloadProgress: (handler) => {
      const listener = (_event, payload) => handler(payload);
      ipcRenderer.on('update:downloadProgress', listener);
      return () => ipcRenderer.removeListener('update:downloadProgress', listener);
    },
    onUpdateDownloaded: (handler) => {
      const listener = (_event, payload) => handler(payload);
      ipcRenderer.on('update:downloaded', listener);
      return () => ipcRenderer.removeListener('update:downloaded', listener);
    },
    onUpdateError: (handler) => {
      const listener = (_event, payload) => handler(payload);
      ipcRenderer.on('update:error', listener);
      return () => ipcRenderer.removeListener('update:error', listener);
    },
  },
};

contextBridge.exposeInMainWorld('api', api);
