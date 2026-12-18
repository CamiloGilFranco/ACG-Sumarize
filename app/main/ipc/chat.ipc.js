function registerChatIpc(ipcMain, services) {
  const ragService = services?.rag;
  const emitToRenderer = services?.emitToRenderer;

  if (!ipcMain || !ragService || typeof emitToRenderer !== 'function') {
    throw new Error('registerChatIpc requires ipcMain, rag service, and emitToRenderer');
  }

  ipcMain.handle('chat:ask', async (_event, payload) => {
    const { requestId, question, sessionId, history } = payload || {};
    try {
      await ragService.chatStream({ requestId, question, sessionId, history }, (evt) => {
        emitToRenderer(`chat:${evt.type}`, { requestId, ...evt });
      });
      return { ok: true };
    } catch (error) {
      if (error?.cancelled) {
        return { ok: true, cancelled: true };
      }
      emitToRenderer('chat:error', { requestId, type: 'error', message: String(error.message || error) });
      return { ok: false, error: String(error.message || error) };
    }
  });

  ipcMain.handle('chat:cancel', async (_event, payload) => {
    ragService.cancelChat(payload?.requestId);
    return { ok: true };
  });

  ipcMain.handle('chat:indexAll', async () => ragService.indexAllPending());

  ipcMain.handle('chat:reindexSession', async (_event, payload) => {
    await ragService.indexSession(payload?.sessionId, { force: true });
    return { ok: true };
  });
}

module.exports = {
  registerChatIpc,
};
