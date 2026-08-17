import { useEffect, useRef, useState } from 'react';
import { apiClient } from '../services/apiClient';
import Icon from './Icon';
import Markdown from './Markdown';
import InlineBanner from './InlineBanner';

const HISTORY_TURNS = 6;

function buildHistory(messages) {
  return messages
    .filter((message) => !message.error && message.text)
    .slice(-HISTORY_TURNS)
    .map((message) => ({ role: message.role, content: message.text }));
}

function ChatWidget({
  scope,
  sessionId,
  sessionName,
  hasAnyReadySession,
  embeddingsReady,
  embeddingsStatusHint,
  onOpenSettings,
}) {
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [reindexing, setReindexing] = useState(false);
  const [panelError, setPanelError] = useState('');
  const activeRequestIdRef = useRef(null);
  const bodyRef = useRef(null);

  const isSessionScope = scope === 'session';
  const canChat = isSessionScope ? Boolean(embeddingsReady) : Boolean(hasAnyReadySession);

  const updateMessage = (id, updater) => {
    setMessages((prev) => prev.map((message) => (message.id === id ? { ...message, ...updater(message) } : message)));
  };

  useEffect(() => {
    const offSources = apiClient.onChatSources((payload) => {
      if (payload.requestId !== activeRequestIdRef.current) return;
      updateMessage(payload.requestId, () => ({ sources: payload.sources || [] }));
    });
    const offDelta = apiClient.onChatDelta((payload) => {
      if (payload.requestId !== activeRequestIdRef.current) return;
      updateMessage(payload.requestId, (message) => ({ text: (message.text || '') + (payload.text || '') }));
    });
    const offDone = apiClient.onChatDone((payload) => {
      if (payload.requestId !== activeRequestIdRef.current) return;
      updateMessage(payload.requestId, () => ({ pending: false }));
      setSending(false);
    });
    const offError = apiClient.onChatError((payload) => {
      if (payload.requestId !== activeRequestIdRef.current) return;
      updateMessage(payload.requestId, () => ({
        pending: false,
        error: payload.message || 'Ocurrió un error al generar la respuesta.',
      }));
      setSending(false);
    });

    return () => {
      offSources();
      offDelta();
      offDone();
      offError();
    };
  }, []);

  useEffect(() => {
    if (bodyRef.current) {
      bodyRef.current.scrollTop = bodyRef.current.scrollHeight;
    }
  }, [messages, open]);

  const send = () => {
    const question = input.trim();
    if (!question || sending) return;

    const requestId = crypto.randomUUID();
    const history = buildHistory(messages);

    setInput('');
    setMessages((prev) => [
      ...prev,
      { id: `${requestId}-user`, role: 'user', text: question },
      { id: requestId, role: 'assistant', text: '', pending: true, sources: [] },
    ]);
    setSending(true);
    activeRequestIdRef.current = requestId;

    apiClient
      .askChat({ requestId, question, sessionId: isSessionScope ? sessionId : null, history })
      .catch(() => {});
  };

  const handleReindex = async () => {
    setReindexing(true);
    setPanelError('');
    try {
      await apiClient.reindexSessionEmbeddings(sessionId);
    } catch (error) {
      setPanelError(error.message);
    } finally {
      setReindexing(false);
    }
  };

  const emptyStateHint = () => {
    if (embeddingsStatusHint === 'indexing') {
      return (
        <>
          <span className="spinner" />
          <p>Indexando esta sesión…</p>
        </>
      );
    }

    let text = 'Esta sesión aún no está indexada para el chat.';
    let buttonLabel = 'Indexar esta sesión';
    if (embeddingsStatusHint === 'error') {
      text = 'Hubo un error al indexar esta sesión.';
      buttonLabel = 'Reintentar indexación';
    } else if (embeddingsStatusHint === 'stale') {
      text = 'El modelo de embeddings cambió: esta sesión necesita reindexarse.';
      buttonLabel = 'Reindexar';
    }

    return (
      <>
        <p>{text}</p>
        <button type="button" className="btn btn-primary btn-sm" onClick={handleReindex} disabled={reindexing}>
          {reindexing ? 'Indexando…' : buttonLabel}
        </button>
      </>
    );
  };

  return (
    <>
      <button
        type="button"
        className="btn btn-primary chat-fab"
        onClick={() => setOpen((value) => !value)}
        aria-label={open ? 'Cerrar chat' : 'Abrir chat con IA'}
      >
        <Icon name={open ? 'close' : 'chat'} size={22} />
      </button>

      {open && (
        <section className="chat-panel">
          <div className="chat-panel-head">
            <div>
              <span className="eyebrow">{isSessionScope ? 'Chat de sesión' : 'Chat general'}</span>
              <h2 style={{ fontSize: '0.92rem' }}>{isSessionScope ? sessionName : 'Todas las sesiones indexadas'}</h2>
            </div>
            <button type="button" className="btn btn-icon btn-ghost" aria-label="Cerrar chat" onClick={() => setOpen(false)}>
              <Icon name="close" size={16} />
            </button>
          </div>

          {panelError && <InlineBanner error={panelError} />}

          {!canChat ? (
            <div className="chat-empty-state">
              {isSessionScope ? (
                emptyStateHint()
              ) : (
                <>
                  <p>Todavía no hay sesiones indexadas para el chat general.</p>
                  <p>
                    Activa &ldquo;Indexar para el chat con IA&rdquo; al crear una sesión, o indexa una existente desde
                    su detalle.
                  </p>
                  {onOpenSettings && (
                    <button type="button" className="btn btn-sm" onClick={onOpenSettings}>
                      Ir a Configuración
                    </button>
                  )}
                </>
              )}
            </div>
          ) : (
            <>
              <div className="chat-panel-body" ref={bodyRef}>
                {messages.length === 0 && (
                  <p className="chat-empty-state">
                    {isSessionScope
                      ? `Pregunta lo que quieras sobre "${sessionName}".`
                      : 'Pregunta lo que quieras sobre tus sesiones indexadas.'}
                  </p>
                )}
                {messages.map((message) => (
                  <div key={message.id} className={`chat-message chat-message-${message.role}`}>
                    {message.role === 'assistant' ? (
                      <>
                        {message.pending && !message.text && !message.error && (
                          <span className="loading-row" style={{ padding: 0 }}>
                            <span className="spinner" /> Pensando…
                          </span>
                        )}
                        {message.text && <Markdown content={message.text} emptyLabel="" />}
                        {message.error && <p className="chat-message-error">{message.error}</p>}
                        {message.sources?.length > 0 && (
                          <div className="chat-sources">
                            {message.sources.map((source, index) => (
                              <span key={index} className="chat-source-chip">
                                {source.sessionName}
                              </span>
                            ))}
                          </div>
                        )}
                      </>
                    ) : (
                      <p style={{ margin: 0 }}>{message.text}</p>
                    )}
                  </div>
                ))}
              </div>

              <form
                className="chat-panel-footer"
                onSubmit={(event) => {
                  event.preventDefault();
                  send();
                }}
              >
                <div className="chat-input-row">
                  <input
                    type="text"
                    value={input}
                    onChange={(event) => setInput(event.target.value)}
                    placeholder="Escribe tu pregunta…"
                    disabled={sending}
                  />
                  <button type="submit" className="btn btn-icon btn-primary" disabled={sending || !input.trim()} aria-label="Enviar">
                    <Icon name="send" size={16} />
                  </button>
                </div>
              </form>
            </>
          )}
        </section>
      )}
    </>
  );
}

export default ChatWidget;
