import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { apiClient } from '../services/apiClient';
import { cancelCapture, startCapture } from '../services/recordingService';
import Icon from '../components/Icon';
import Logo from '../components/Logo';
import StatusBadge from '../components/StatusBadge';
import EmbeddingsBadge from '../components/EmbeddingsBadge';
import InlineBanner from '../components/InlineBanner';
import ChatWidget from '../components/ChatWidget';

const initialSettings = {
  provider: 'openai',
  apiKey: '',
  outputDir: '',
  language: 'es',
  transcriptionModel: 'whisper-1',
  summaryModel: 'gpt-4o-mini',
  embeddingsProvider: 'openai',
  embeddingsApiKey: '',
  embeddingsBaseUrl: '',
  embeddingsModel: '',
  chatProvider: 'openai',
  chatApiKey: '',
  chatBaseUrl: '',
  chatModel: '',
};

const initialSession = {
  name: '',
  audioMode: 'both',
  micDeviceId: '',
  micDeviceLabel: '',
  summaryContext: '',
  indexToChat: false,
};

const ACTIVE_STATUSES = new Set(['recording', 'paused', 'processing']);

function SettingsFields({ form, isCloud, onChange, apiKeyOptional }) {
  const isChatCloud = form.chatProvider === 'openai' || form.chatProvider === 'anthropic';

  return (
    <>
      <label>
        Proveedor
        <select value={form.provider} onChange={onChange('provider')}>
          <option value="openai">OpenAI</option>
          <option value="anthropic">Anthropic</option>
          <option value="ollama">Ollama</option>
          <option value="custom">Custom</option>
        </select>
      </label>
      {isCloud && (
        <label>
          {apiKeyOptional ? 'API key (opcional si ya existe)' : 'API key'}
          <input type="password" value={form.apiKey} onChange={onChange('apiKey')} autoComplete="off" />
        </label>
      )}
      <label>
        Directorio de salida
        <input type="text" value={form.outputDir} onChange={onChange('outputDir')} />
      </label>
      <div className="form-grid-2">
        <label>
          Idioma
          <input type="text" value={form.language} onChange={onChange('language')} />
        </label>
        <label>
          Modelo transcripción
          <input type="text" value={form.transcriptionModel} onChange={onChange('transcriptionModel')} />
        </label>
      </div>
      <label>
        Modelo resumen
        <input type="text" value={form.summaryModel} onChange={onChange('summaryModel')} />
      </label>

      <hr className="settings-divider" />
      <h3>Embeddings (indexado para el chat)</h3>
      <label>
        Proveedor de embeddings
        <select value={form.embeddingsProvider} onChange={onChange('embeddingsProvider')}>
          <option value="openai">OpenAI</option>
          <option value="ollama">Ollama</option>
          <option value="custom">Custom</option>
        </select>
      </label>
      {form.embeddingsProvider === 'openai' && (
        <label>
          API key de embeddings
          <input type="password" value={form.embeddingsApiKey} onChange={onChange('embeddingsApiKey')} autoComplete="off" />
        </label>
      )}
      {(form.embeddingsProvider === 'ollama' || form.embeddingsProvider === 'custom') && (
        <label>
          URL base de embeddings
          <input
            type="text"
            value={form.embeddingsBaseUrl}
            onChange={onChange('embeddingsBaseUrl')}
            placeholder="http://localhost:11434"
          />
        </label>
      )}
      <label>
        Modelo de embeddings
        <input
          type="text"
          value={form.embeddingsModel}
          onChange={onChange('embeddingsModel')}
          placeholder="text-embedding-3-small"
        />
      </label>
      <p className="hint">
        <Icon name="alert" size={15} />
        Cambiar el modelo de embeddings marcará las sesiones ya indexadas como "requiere reindexar".
      </p>

      <hr className="settings-divider" />
      <h3>Chat con IA</h3>
      <label>
        Proveedor de chat
        <select value={form.chatProvider} onChange={onChange('chatProvider')}>
          <option value="openai">OpenAI</option>
          <option value="anthropic">Anthropic</option>
          <option value="ollama">Ollama</option>
          <option value="custom">Custom</option>
        </select>
      </label>
      {isChatCloud && (
        <label>
          API key de chat
          <input type="password" value={form.chatApiKey} onChange={onChange('chatApiKey')} autoComplete="off" />
        </label>
      )}
      {(form.chatProvider === 'ollama' || form.chatProvider === 'custom') && (
        <label>
          URL base de chat
          <input
            type="text"
            value={form.chatBaseUrl}
            onChange={onChange('chatBaseUrl')}
            placeholder="http://localhost:11434"
          />
        </label>
      )}
      <label>
        Modelo de chat
        <input type="text" value={form.chatModel} onChange={onChange('chatModel')} placeholder="gpt-4o-mini" />
      </label>
    </>
  );
}

function HomePage() {
  const navigate = useNavigate();
  const [settings, setSettings] = useState(null);
  const [form, setForm] = useState(initialSettings);
  const [sessionForm, setSessionForm] = useState(initialSession);
  const [sessions, setSessions] = useState([]);
  const [showSettings, setShowSettings] = useState(false);
  const [showNewSessionModal, setShowNewSessionModal] = useState(false);
  const [showUploadModal, setShowUploadModal] = useState(false);
  const [micDevices, setMicDevices] = useState([]);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [resourceFile, setResourceFile] = useState(null);
  const [loading, setLoading] = useState(true);

  const loadDevices = async () => {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
    stream.getTracks().forEach((track) => track.stop());
    const devices = await navigator.mediaDevices.enumerateDevices();
    const mics = devices
      .filter((item) => item.kind === 'audioinput')
      .map((item) => ({ id: item.deviceId, label: item.label || `Mic ${item.deviceId.slice(0, 6)}` }));
    setMicDevices(mics);

    setSessionForm((prev) => ({
      ...prev,
      micDeviceId: prev.micDeviceId || mics[0]?.id || '',
      micDeviceLabel: prev.micDeviceLabel || mics[0]?.label || '',
    }));
  };

  const load = async () => {
    const [existing, defaults, list] = await Promise.all([
      apiClient.getSettings(),
      apiClient.getSettingsDefaults(),
      apiClient.listSessions(),
    ]);
    setSettings(existing);
    setSessions(list);
    if (!existing) {
      setForm((prev) => ({ ...prev, ...defaults }));
    } else {
      setForm((prev) => ({
        ...prev,
        provider: existing.provider,
        apiKey: '',
        outputDir: existing.outputDir,
        language: existing.language,
        transcriptionModel: existing.transcriptionModel,
        summaryModel: existing.summaryModel,
        embeddingsProvider: existing.embeddingsProvider || 'openai',
        embeddingsApiKey: '',
        embeddingsBaseUrl: existing.embeddingsBaseUrl || '',
        embeddingsModel: existing.embeddingsModel || '',
        chatProvider: existing.chatProvider || 'openai',
        chatApiKey: '',
        chatBaseUrl: existing.chatBaseUrl || '',
        chatModel: existing.chatModel || '',
      }));
    }
  };

  useEffect(() => {
    Promise.all([load(), loadDevices()])
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));

    const offEmbeddingsModelChanged = apiClient.onSettingsEmbeddingsModelChanged(() => {
      load().catch(() => {});
    });

    return () => {
      offEmbeddingsModelChanged();
    };
  }, []);

  const isCloud = form.provider === 'openai' || form.provider === 'anthropic';

  const onChange = (key) => (event) => setForm((prev) => ({ ...prev, [key]: event.target.value }));
  const onSessionChange = (key) => (event) =>
    setSessionForm((prev) => ({ ...prev, [key]: event.target.value }));

  const onMicChange = (event) => {
    const selected = micDevices.find((item) => item.id === event.target.value);
    setSessionForm((prev) => ({
      ...prev,
      micDeviceId: selected?.id || '',
      micDeviceLabel: selected?.label || '',
    }));
  };

  const toggleIndexToChat = () => {
    setSessionForm((prev) => ({ ...prev, indexToChat: !prev.indexToChat }));
  };

  const saveSettings = async (event) => {
    event.preventDefault();
    setError('');
    setStatus('');
    try {
      await apiClient.testProvider(form);
      const saved = await apiClient.saveSettings(form);
      setSettings(saved);
      setShowSettings(false);
      setStatus('Configuración guardada correctamente.');
    } catch (e) {
      setError(e.message);
    }
  };

  const startSession = async (event) => {
    event.preventDefault();
    setError('');
    setStatus('');
    try {
      if ((sessionForm.audioMode === 'mic' || sessionForm.audioMode === 'both') && !sessionForm.micDeviceId) {
        throw new Error('Selecciona un micrófono para iniciar la sesión');
      }
      await startCapture({
        audioMode: sessionForm.audioMode,
        micDeviceId: sessionForm.micDeviceId,
      });
      const created = await apiClient.createSession(sessionForm);
      await apiClient.startRecording(created.id);
      setSessionForm((prev) => ({ ...initialSession, micDeviceId: prev.micDeviceId, micDeviceLabel: prev.micDeviceLabel }));
      setShowNewSessionModal(false);
      await load();
      navigate(`/session/${created.id}/active`);
    } catch (e) {
      await cancelCapture();
      setError(e.message);
    }
  };

  const pickResource = async () => {
    const picked = await apiClient.pickResourceFile();
    if (!picked) {
      return;
    }
    setResourceFile(picked);
  };

  const submitResourceSession = async (event) => {
    event.preventDefault();
    setError('');
    setStatus('');
    try {
      if (!sessionForm.name.trim()) {
        throw new Error('El nombre de sesión es requerido');
      }
      if (!resourceFile?.path) {
        throw new Error('Selecciona un archivo de audio o video');
      }

      const created = await apiClient.createFromResource({
        name: sessionForm.name,
        resourcePath: resourceFile.path,
        summaryContext: sessionForm.summaryContext,
        indexToChat: sessionForm.indexToChat,
      });

      setShowUploadModal(false);
      setResourceFile(null);
      setSessionForm((prev) => ({ ...initialSession, micDeviceId: prev.micDeviceId, micDeviceLabel: prev.micDeviceLabel }));
      await load();
      navigate(`/session/${created.id}/active`);
    } catch (e) {
      setError(e.message);
    }
  };

  const removeSession = async (session) => {
    const ok = window.confirm(`Eliminar sesión "${session.name}"? Esta acción no se puede deshacer.`);
    if (!ok) return;
    await apiClient.deleteSession(session.id);
    await load();
  };

  const openSettingsModal = () => {
    setError('');
    setStatus('');
    setShowSettings(true);
  };
  const closeSettingsModal = () => {
    setError('');
    setStatus('');
    setShowSettings(false);
  };

  const openNewSessionModal = () => {
    setError('');
    setStatus('');
    setShowNewSessionModal(true);
  };
  const closeNewSessionModal = () => {
    setError('');
    setStatus('');
    setShowNewSessionModal(false);
  };

  const openUploadModal = () => {
    setError('');
    setStatus('');
    setShowUploadModal(true);
  };
  const closeUploadModal = () => {
    setError('');
    setStatus('');
    setShowUploadModal(false);
  };

  const isModalOpen = showSettings || showNewSessionModal || showUploadModal;
  const hasAnyReadySession = sessions.some((session) => session.embeddingsStatus === 'ready');

  return (
    <main className="app-shell">
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark"><Logo /></div>
          <div className="brand-text">
            <h1>Adcagi Resume</h1>
            <p className="brand-sub">Graba, transcribe y resume tus reuniones</p>
          </div>
        </div>
        {settings && (
          <div className="topbar-actions">
            <button
              type="button"
              className="btn btn-icon"
              title="Configuración"
              aria-label="Configuración"
              onClick={openSettingsModal}
            >
              <Icon name="gear" />
            </button>
          </div>
        )}
      </header>

      {!isModalOpen && <InlineBanner error={error} status={status} />}

      {loading && (
        <div className="loading-row">
          <span className="spinner" />
          Cargando…
        </div>
      )}

      {!loading && !settings && (
        <section className="card onboarding-card">
          <div className="card-header">
            <h2>Configuración inicial</h2>
            <p className="lead">Conecta un proveedor de transcripción para empezar a grabar reuniones.</p>
          </div>
          <form className="settings-form" onSubmit={saveSettings}>
            <SettingsFields form={form} isCloud={isCloud} onChange={onChange} apiKeyOptional={false} />
            <button className="btn btn-primary" type="submit">Guardar configuración</button>
          </form>
        </section>
      )}

      {!loading && settings && (
        <section className="card">
          <div className="section-head">
            <h2>Sesiones</h2>
            <div className="button-row">
              <button type="button" className="btn btn-primary" onClick={openNewSessionModal}>
                <Icon name="plus" size={16} />
                Nueva sesión
              </button>
              <button type="button" className="btn" onClick={openUploadModal}>
                <Icon name="upload" size={16} />
                Cargar recurso
              </button>
            </div>
          </div>

          {sessions.length === 0 ? (
            <div className="empty-state">
              <Icon name="mic" size={30} strokeWidth={1.4} />
              <p>Aún no hay sesiones. Inicia una grabación o carga un archivo para comenzar.</p>
            </div>
          ) : (
            <div className="sessions-grid">
              {sessions.map((session) => (
                <article className="session-card" key={session.id}>
                  <div className="session-card-head">
                    <h4>{session.name}</h4>
                    <StatusBadge status={session.status} />
                  </div>
                  <div className="session-meta">
                    <span><strong>Duración:</strong> {session.durationSeconds || 0}s</span>
                  </div>
                  {session.status === 'completed' && (
                    <div className="top-gap">
                      <EmbeddingsBadge status={session.embeddingsStatus} />
                    </div>
                  )}
                  <div className="session-actions">
                    {ACTIVE_STATUSES.has(session.status) ? (
                      <button type="button" className="btn btn-sm btn-primary" onClick={() => navigate(`/session/${session.id}/active`)}>
                        Ir a sesión activa
                      </button>
                    ) : (
                      <button type="button" className="btn btn-sm" onClick={() => navigate(`/session/${session.id}/detail`)}>
                        Ver detalle
                      </button>
                    )}
                    <button type="button" className="btn btn-sm btn-icon" title="Abrir carpeta" aria-label="Abrir carpeta" onClick={() => apiClient.openPath(session.sessionDir)}>
                      <Icon name="folder" size={15} />
                    </button>
                    {session.status === 'error' && (
                      <button
                        type="button"
                        className="btn btn-sm btn-icon"
                        title="Reintentar"
                        aria-label="Reintentar"
                        onClick={async () => {
                          await apiClient.retryProcessing(session.id);
                          await load();
                        }}
                      >
                        <Icon name="refresh" size={15} />
                      </button>
                    )}
                    {session.status !== 'recording' && session.status !== 'paused' && (
                      <button className="btn btn-sm btn-icon btn-danger-outline" type="button" title="Eliminar" aria-label="Eliminar" onClick={() => removeSession(session)}>
                        <Icon name="trash" size={15} />
                      </button>
                    )}
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>
      )}

      {showSettings && settings && (
        <div className="modal-backdrop" onClick={closeSettingsModal}>
          <section className="modal-card" onClick={(event) => event.stopPropagation()}>
            <div className="modal-head">
              <h2>Configuración</h2>
              <button type="button" className="btn btn-icon btn-ghost" aria-label="Cerrar" onClick={closeSettingsModal}>
                <Icon name="close" size={16} />
              </button>
            </div>
            <InlineBanner error={error} status={status} />
            <form className="settings-form" onSubmit={saveSettings}>
              <SettingsFields form={form} isCloud={isCloud} onChange={onChange} apiKeyOptional />
              <div className="button-row button-row-end top-gap">
                <button type="button" className="btn" onClick={closeSettingsModal}>Cancelar</button>
                <button className="btn btn-primary" type="submit">Guardar cambios</button>
              </div>
            </form>
          </section>
        </div>
      )}

      {showNewSessionModal && (
        <div className="modal-backdrop" onClick={closeNewSessionModal}>
          <section className="modal-card" onClick={(event) => event.stopPropagation()}>
            <div className="modal-head">
              <h2>Nueva sesión</h2>
              <button type="button" className="btn btn-icon btn-ghost" aria-label="Cerrar" onClick={closeNewSessionModal}>
                <Icon name="close" size={16} />
              </button>
            </div>
            <InlineBanner error={error} status={status} />
            <form className="settings-form" onSubmit={startSession}>
              <label>
                Nombre de la sesión
                <input type="text" value={sessionForm.name} onChange={onSessionChange('name')} placeholder="Ej: Reunión de seguimiento" />
              </label>
              <label>
                Fuente de audio
                <select value={sessionForm.audioMode} onChange={onSessionChange('audioMode')}>
                  <option value="mic">Solo micrófono</option>
                  <option value="system">Solo sistema</option>
                  <option value="both">Micrófono + sistema</option>
                </select>
              </label>
              {(sessionForm.audioMode === 'mic' || sessionForm.audioMode === 'both') && (
                <label>
                  Micrófono
                  <select value={sessionForm.micDeviceId} onChange={onMicChange}>
                    {micDevices.map((device) => (
                      <option key={device.id} value={device.id}>{device.label}</option>
                    ))}
                  </select>
                </label>
              )}
              {(sessionForm.audioMode === 'system' || sessionForm.audioMode === 'both') && (
                <p className="hint">
                  <Icon name="monitor" size={15} />
                  El audio del sistema se captura automáticamente por loopback.
                </p>
              )}
              <label>
                Contexto para el resumen (opcional)
                <textarea
                  className="text-area"
                  value={sessionForm.summaryContext || ''}
                  onChange={onSessionChange('summaryContext')}
                  placeholder="Ej: Reunión de seguimiento. Prioriza bloqueos, acuerdos y responsables."
                />
              </label>
              <div className="mute-row">
                <span className="mute-row-label">
                  <Icon name="chat" size={16} />
                  Indexar para el chat con IA
                </span>
                <button
                  type="button"
                  className={sessionForm.indexToChat ? 'switch on' : 'switch off'}
                  role="switch"
                  aria-checked={sessionForm.indexToChat}
                  aria-label="Indexar para el chat con IA"
                  onClick={toggleIndexToChat}
                />
              </div>
              <div className="button-row button-row-end top-gap">
                <button type="button" className="btn" onClick={() => loadDevices().catch((e) => setError(e.message))}>
                  <Icon name="refresh" size={15} />
                  Actualizar dispositivos
                </button>
                <button type="button" className="btn" onClick={closeNewSessionModal}>Cancelar</button>
                <button type="submit" className="btn btn-primary">Iniciar nueva sesión</button>
              </div>
            </form>
          </section>
        </div>
      )}

      {showUploadModal && (
        <div className="modal-backdrop" onClick={closeUploadModal}>
          <section className="modal-card" onClick={(event) => event.stopPropagation()}>
            <div className="modal-head">
              <h2>Cargar recurso</h2>
              <button type="button" className="btn btn-icon btn-ghost" aria-label="Cerrar" onClick={closeUploadModal}>
                <Icon name="close" size={16} />
              </button>
            </div>
            <InlineBanner error={error} status={status} />
            <form className="settings-form" onSubmit={submitResourceSession}>
              <label>
                Nombre de la sesión
                <input type="text" value={sessionForm.name} onChange={onSessionChange('name')} />
              </label>

              <label>
                Archivo de audio o video
                <div className="field-picker">
                  <button type="button" className="btn" onClick={pickResource}>
                    <Icon name="file" size={15} />
                    Seleccionar archivo
                  </button>
                  <span className={resourceFile?.name ? 'picked-name is-set' : 'picked-name'}>
                    {resourceFile?.name || 'Ningún archivo seleccionado'}
                  </span>
                </div>
              </label>

              <label>
                Contexto para el resumen (opcional)
                <textarea
                  className="text-area"
                  value={sessionForm.summaryContext || ''}
                  onChange={onSessionChange('summaryContext')}
                  placeholder="Ej: Reunión de seguimiento. Prioriza bloqueos, acuerdos y responsables."
                />
              </label>

              <div className="mute-row">
                <span className="mute-row-label">
                  <Icon name="chat" size={16} />
                  Indexar para el chat con IA
                </span>
                <button
                  type="button"
                  className={sessionForm.indexToChat ? 'switch on' : 'switch off'}
                  role="switch"
                  aria-checked={sessionForm.indexToChat}
                  aria-label="Indexar para el chat con IA"
                  onClick={toggleIndexToChat}
                />
              </div>

              <div className="button-row button-row-end top-gap">
                <button type="button" className="btn" onClick={closeUploadModal}>Cancelar</button>
                <button type="submit" className="btn btn-primary">Procesar recurso</button>
              </div>
            </form>
          </section>
        </div>
      )}

      {settings && (
        <ChatWidget
          scope="global"
          sessionId={null}
          hasAnyReadySession={hasAnyReadySession}
          onOpenSettings={openSettingsModal}
        />
      )}
    </main>
  );
}

export default HomePage;
