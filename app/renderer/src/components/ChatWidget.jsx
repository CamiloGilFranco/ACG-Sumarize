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

// Una entrada por sesion (no una por fragmento), con sus fragmentos para poder verlos.
function groupSourcesBySession(sources) {
  const groups = new Map();
  (sources || []).forEach((source) => {
    const key = source.sessionId || source.sessionName;
    const group = groups.get(key) || { key, sessionName: source.sessionName, sessionDate: source.sessionDate, fragments: [] };
    group.fragments.push(source);
    groups.set(key, group);
  });
  return [...groups.values()];
}

const SOURCE_LABELS = { transcript: 'Transcripción', summary: 'Resumen' };

function ChatSources({ sources }) {
  const [openKey, setOpenKey] = useState(null);
  const groups = groupSourcesBySession(sources);
  if (!groups.length) return null;
  const openGroup = groups.find((group) => group.key === openKey);

  return (
    <div className="chat-sources-wrap">
      <div className="chat-sources">
        {groups.map((group) => (
          <button
            key={group.key}
            type="button"
            className={`chat-source-chip${group.key === openKey ? ' active' : ''}`}
            title="Ver los fragmentos usados de esta sesión"
            aria-expanded={group.key === openKey}
            onClick={() => setOpenKey((current) => (current === group.key ? null : group.key))}
          >
            {group.sessionName}
            {group.sessionDate ? ` · ${group.sessionDate}` : ''}
            {group.fragments.length > 1 ? ` (${group.fragments.length})` : ''}
          </button>
        ))}
      </div>
      {openGroup && (
        <div className="chat-source-fragments">
          {openGroup.fragments.map((fragment, index) => (
            <blockquote key={index} className="chat-source-fragment">
              <span className="chat-source-fragment-label">{SOURCE_LABELS[fragment.source] || fragment.source}</span>
              {fragment.text}
            </blockquote>
          ))}
        </div>
      )}
    </div>
  );
}

function ChatWidget({
  scope,
  sessionId,
  sessionName,
  hasAnyReadySession,
  embeddingsReady,
  embeddingsStatusHint,
  onOpenSettings,
  pendingIndexCount = 0,
  indexingCount = 0,
}) {
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [reindexing, setReindexing] = useState(false);
  const [panelError, setPanelError] = useState('');
  const [indexAllRequested, setIndexAllRequested] = useState(false);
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

  // Detiene la respuesta en curso: el proceso del modelo se corta y se conserva lo ya recibido.
  const stop = () => {
    const requestId = activeRequestIdRef.current;
    if (!requestId) return;
    activeRequestIdRef.current = null;
    apiClient.cancelChat(requestId).catch(() => {});
    updateMessage(requestId, () => ({ pending: false, stopped: true }));
    setSending(false);
  };

  const handleIndexAll = async () => {
    setPanelError('');
    setIndexAllRequested(true);
    try {
      await apiClient.indexAllSessions();
    } catch (error) {
      setPanelError(error.message);
      setIndexAllRequested(false);
    }
  };

  const showIndexing = indexingCount > 0 || (indexAllRequested && pendingIndexCount > 0);
  const indexAllBar =
    !isSessionScope && (pendingIndexCount > 0 || indexingCount > 0) ? (
      <div className="chat-index-bar">
        {showIndexing ? (
          <span className="loading-row" style={{ padding: 0 }}>
            <span className="spinner" /> Indexando sesiones para el chat…
          </span>
        ) : (
          <>
            <span>
              {pendingIndexCount === 1
                ? '1 sesión no está indexada y el chat no la ve.'
                : `${pendingIndexCount} sesiones no están indexadas y el chat no las ve.`}
            </span>
            <button type="button" className="btn btn-sm" onClick={handleIndexAll}>
              Indexar todas
            </button>
          </>
        )}
      </div>
    ) : null;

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
          {indexAllBar}

          {!canChat ? (
            <div className="chat-empty-state">
              {isSessionScope ? (
                emptyStateHint()
              ) : (
                <>
                  <p>Todavía no hay sesiones indexadas para el chat general.</p>
                  <p>
                    {pendingIndexCount > 0
                      ? 'Usa “Indexar todas” para que el chat pueda responder sobre tus sesiones.'
                      : 'Activa “Indexar para el chat con IA” al crear una sesión, o indexa una existente desde su detalle.'}
                  </p>
                  {onOpenSettings && pendingIndexCount === 0 && (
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
                        {message.stopped && <p className="chat-message-note">Respuesta detenida.</p>}
                        {message.error && <p className="chat-message-error">{message.error}</p>}
                        <ChatSources sources={message.sources} />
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
                  {sending ? (
                    <button type="button" className="btn btn-icon" onClick={stop} aria-label="Detener respuesta" title="Detener respuesta">
                      <Icon name="stop" size={16} />
                    </button>
                  ) : (
                    <button type="submit" className="btn btn-icon btn-primary" disabled={!input.trim()} aria-label="Enviar">
                      <Icon name="send" size={16} />
                    </button>
                  )}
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
