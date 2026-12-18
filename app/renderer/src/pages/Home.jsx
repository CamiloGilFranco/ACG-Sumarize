import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { apiClient } from '../services/apiClient';
import { attachCaptureSession, cancelCapture, startCapture } from '../services/recordingService';
import Icon from '../components/Icon';
import logoMark from '../assets/logo-mark.png';
import StatusBadge from '../components/StatusBadge';
import EmbeddingsBadge from '../components/EmbeddingsBadge';
import InlineBanner from '../components/InlineBanner';
import ChatWidget from '../components/ChatWidget';
import { formatDuration } from '../utils/format';

const LANGUAGE_OPTIONS = [
  { value: 'es', label: 'Español' },
  { value: 'en', label: 'Inglés' },
  { value: 'pt', label: 'Portugués' },
  { value: 'fr', label: 'Francés' },
  { value: 'de', label: 'Alemán' },
  { value: 'it', label: 'Italiano' },
  { value: 'ca', label: 'Catalán' },
  { value: 'nl', label: 'Neerlandés' },
  { value: 'ru', label: 'Ruso' },
  { value: 'zh', label: 'Chino' },
  { value: 'ja', label: 'Japonés' },
  { value: 'ko', label: 'Coreano' },
];

const MAIN_PROVIDER_OPTIONS = [
  { value: 'openai', label: 'OpenAI' },
  { value: 'anthropic', label: 'Anthropic' },
  { value: 'ollama', label: 'Ollama' },
  { value: 'custom', label: 'Custom' },
];

// El pipeline de procesamiento (python/main.py) solo implementa OpenAI para transcripcion y
// resumen. Ofrecer otros proveedores aqui haria fallar cada sesion al terminar de grabar.
const PIPELINE_PROVIDER_OPTIONS = [{ value: 'openai', label: 'OpenAI' }];
const PIPELINE_PROVIDERS = new Set(PIPELINE_PROVIDER_OPTIONS.map((option) => option.value));

const EMBEDDINGS_PROVIDER_OPTIONS = [
  { value: 'openai', label: 'OpenAI' },
  { value: 'ollama', label: 'Ollama' },
  { value: 'custom', label: 'Custom' },
];

const initialSettings = {
  outputDir: '',
  language: 'es',
  transcriptionProvider: 'openai',
  transcriptionApiKey: '',
  transcriptionBaseUrl: '',
  transcriptionModel: 'whisper-1',
  summaryProvider: 'openai',
  summaryApiKey: '',
  summaryBaseUrl: '',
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

function needsApiKey(provider) {
  return provider === 'openai' || provider === 'anthropic';
}

function getConfigWarnings(settings) {
  if (!settings) return [];
  const warnings = [];

  if (!settings.transcriptionProvider || !settings.transcriptionModel) {
    warnings.push('Falta configurar el modelo de transcripción.');
  } else if (!PIPELINE_PROVIDERS.has(settings.transcriptionProvider)) {
    warnings.push('El proveedor de transcripción configurado no está soportado. Cambia a OpenAI en Configuración.');
  } else if (needsApiKey(settings.transcriptionProvider) && !settings.hasTranscriptionApiKey) {
    warnings.push('Falta la API key de transcripción.');
  }

  if (!settings.summaryProvider || !settings.summaryModel) {
    warnings.push('Falta configurar el modelo de resumen.');
  } else if (!PIPELINE_PROVIDERS.has(settings.summaryProvider)) {
    warnings.push('El proveedor de resumen configurado no está soportado. Cambia a OpenAI en Configuración.');
  } else if (needsApiKey(settings.summaryProvider) && !settings.hasSummaryApiKey) {
    warnings.push('Falta la API key de resumen.');
  }

  if (!settings.chatProvider || !settings.chatModel) {
    warnings.push('Falta configurar el modelo de chat con IA.');
  } else if (needsApiKey(settings.chatProvider) && !settings.hasChatApiKey) {
    warnings.push('Falta la API key de chat con IA.');
  }

  if (settings.embeddingsModel && needsApiKey(settings.embeddingsProvider) && !settings.hasEmbeddingsApiKey) {
    warnings.push('Falta la API key de embeddings.');
  }

  return warnings;
}

// Carga los campos de transcripcion/resumen en el formulario. Si la configuracion guardada usa un
// proveedor que el pipeline no soporta (de versiones anteriores), se reemplaza por OpenAI para que
// al guardar quede una configuracion valida.
function pipelineFields(existing, prefix, defaultModel) {
  const provider = existing[`${prefix}Provider`];
  const supported = PIPELINE_PROVIDERS.has(provider);
  return {
    [`${prefix}Provider`]: supported ? provider : 'openai',
    [`${prefix}ApiKey`]: '',
    [`${prefix}BaseUrl`]: supported ? existing[`${prefix}BaseUrl`] || '' : '',
    [`${prefix}Model`]: supported ? existing[`${prefix}Model`] : defaultModel,
  };
}

function ProviderModelBlock({
  title,
  form,
  onChange,
  providerKey,
  apiKeyKey,
  baseUrlKey,
  modelKey,
  providerOptions,
  modelPlaceholder,
  apiKeyOptional,
  hasSavedApiKey,
}) {
  const provider = form[providerKey];
  const isCloud = provider === 'openai' || provider === 'anthropic';
  const needsBaseUrl = provider === 'ollama' || provider === 'custom';

  return (
    <>
      <h3>{title}</h3>
      <div className="form-grid-2">
        <label>
          Proveedor
          <select value={provider} onChange={onChange(providerKey)}>
            {providerOptions.map((option) => (
              <option key={option.value} value={option.value}>{option.label}</option>
            ))}
          </select>
        </label>
        <label>
          Modelo
          <input type="text" value={form[modelKey]} onChange={onChange(modelKey)} placeholder={modelPlaceholder} />
        </label>
      </div>
      {isCloud && (
        <label>
          <span className="field-label">
            {apiKeyOptional ? 'API key (opcional si ya existe)' : 'API key'}
            {hasSavedApiKey && (
              <span className="key-saved-chip">
                <Icon name="check" size={11} />
                Guardada
              </span>
            )}
          </span>
          <input type="password" value={form[apiKeyKey]} onChange={onChange(apiKeyKey)} autoComplete="off" placeholder={hasSavedApiKey ? '••••••••' : ''} />
        </label>
      )}
      {needsBaseUrl && (
        <label>
          URL base
          <input type="text" value={form[baseUrlKey]} onChange={onChange(baseUrlKey)} placeholder="http://localhost:11434" />
        </label>
      )}
    </>
  );
}

function hasSavedKeyFor(settings, form, providerKey, hasKeyField) {
  if (!settings) return false;
  // The stored "hasXApiKey" flag reflects the provider that's actually persisted — only show
  // the "Guardada" indicator while the form still matches that provider, since we don't know
  // whether a key exists for a provider the user just switched to but hasn't saved yet.
  return form[providerKey] === settings[providerKey] && Boolean(settings[hasKeyField]);
}

function SettingsFields({ form, settings, onChange, apiKeyOptional, onPickOutputDir }) {
  return (
    <>
      <label>
        Directorio de salida
        <div className="field-picker">
          <input
            type="text"
            value={form.outputDir}
            onChange={onChange('outputDir')}
            placeholder="Selecciona una carpeta"
          />
          <button type="button" className="btn btn-sm" onClick={onPickOutputDir}>
            <Icon name="folder" size={14} />
            Elegir carpeta
          </button>
        </div>
      </label>
      <label>
        Idioma
        <select value={form.language} onChange={onChange('language')}>
          {LANGUAGE_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>{option.label}</option>
          ))}
        </select>
      </label>

      <hr className="settings-divider" />
      <ProviderModelBlock
        title="Transcripción"
        form={form}
        onChange={onChange}
        providerKey="transcriptionProvider"
        apiKeyKey="transcriptionApiKey"
        baseUrlKey="transcriptionBaseUrl"
        modelKey="transcriptionModel"
        providerOptions={PIPELINE_PROVIDER_OPTIONS}
        modelPlaceholder="whisper-1"
        apiKeyOptional={apiKeyOptional}
        hasSavedApiKey={hasSavedKeyFor(settings, form, 'transcriptionProvider', 'hasTranscriptionApiKey')}
      />

      <hr className="settings-divider" />
      <ProviderModelBlock
        title="Resumen"
        form={form}
        onChange={onChange}
        providerKey="summaryProvider"
        apiKeyKey="summaryApiKey"
        baseUrlKey="summaryBaseUrl"
        modelKey="summaryModel"
        providerOptions={PIPELINE_PROVIDER_OPTIONS}
        modelPlaceholder="gpt-4o-mini"
        apiKeyOptional={apiKeyOptional}
        hasSavedApiKey={hasSavedKeyFor(settings, form, 'summaryProvider', 'hasSummaryApiKey')}
      />

      <hr className="settings-divider" />
      <ProviderModelBlock
        title="Embeddings (indexado para el chat)"
        form={form}
        onChange={onChange}
        providerKey="embeddingsProvider"
        apiKeyKey="embeddingsApiKey"
        baseUrlKey="embeddingsBaseUrl"
        modelKey="embeddingsModel"
        providerOptions={EMBEDDINGS_PROVIDER_OPTIONS}
        modelPlaceholder="text-embedding-3-small"
        apiKeyOptional={apiKeyOptional}
        hasSavedApiKey={hasSavedKeyFor(settings, form, 'embeddingsProvider', 'hasEmbeddingsApiKey')}
      />
      <p className="hint">
        <Icon name="alert" size={15} />
        Cambiar el modelo de embeddings marcará las sesiones ya indexadas como "requiere reindexar".
      </p>

      <hr className="settings-divider" />
      <ProviderModelBlock
        title="Chat con IA"
        form={form}
        onChange={onChange}
        providerKey="chatProvider"
        apiKeyKey="chatApiKey"
        baseUrlKey="chatBaseUrl"
        modelKey="chatModel"
        providerOptions={MAIN_PROVIDER_OPTIONS}
        modelPlaceholder="gpt-4o-mini"
        apiKeyOptional={apiKeyOptional}
        hasSavedApiKey={hasSavedKeyFor(settings, form, 'chatProvider', 'hasChatApiKey')}
      />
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
        outputDir: existing.outputDir,
        language: existing.language,
        ...pipelineFields(existing, 'transcription', 'whisper-1'),
        ...pipelineFields(existing, 'summary', 'gpt-4o-mini'),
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
    // Carga inicial de datos: refresh es asincrona y solo actualiza el estado cuando llega la
    // respuesta, que es justo el uso que la regla permite; la regla no puede verlo a traves de la funcion.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    Promise.all([load(), loadDevices()])
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));

    const offEmbeddingsModelChanged = apiClient.onSettingsEmbeddingsModelChanged(() => {
      load().catch(() => {});
    });
    // Mantener al dia las insignias "Indexada" y el aviso del chat mientras se indexa.
    const offEmbeddingsStatus = apiClient.onSessionEmbeddingsStatusChanged((payload) => {
      setSessions((prev) =>
        prev.map((session) =>
          session.id === payload?.sessionId
            ? { ...session, embeddingsStatus: payload.status, embeddingsError: payload.error }
            : session
        )
      );
    });

    return () => {
      offEmbeddingsModelChanged();
      offEmbeddingsStatus();
    };
  }, []);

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

  const pickOutputDir = async () => {
    try {
      const picked = await apiClient.pickOutputDir(form.outputDir);
      if (picked?.path) {
        setForm((prev) => ({ ...prev, outputDir: picked.path }));
      }
    } catch (e) {
      setError(e.message);
    }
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
      attachCaptureSession(created.id);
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
  // Sesiones completadas que el chat general todavia no puede ver (aproximado: la validacion exacta,
  // que incluye el modelo de embeddings, la hace el proceso principal al indexar).
  const pendingIndexCount = settings?.embeddingsModel
    ? sessions.filter(
        (session) =>
          session.status === 'completed' && session.embeddingsStatus !== 'ready' && session.embeddingsStatus !== 'indexing'
      ).length
    : 0;
  const indexingCount = sessions.filter((session) => session.embeddingsStatus === 'indexing').length;
  const configWarnings = getConfigWarnings(settings);

  return (
    <main className="app-shell">
      <header className="topbar">
        <div className="brand">
          <img className="brand-mark" src={logoMark} alt="" />
          <div className="brand-text">
            <h1>Mayrilo Recall</h1>
            <p className="brand-sub">Graba, resume y conversa con tus reuniones</p>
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

      {!isModalOpen && !loading && settings && configWarnings.length > 0 && (
        <div className="banner banner-warning">
          <Icon name="alert" size={16} />
          <div className="banner-warning-body">
            <strong>Configuración incompleta</strong>
            <ul>
              {configWarnings.map((warning) => (
                <li key={warning}>{warning}</li>
              ))}
            </ul>
          </div>
          <button type="button" className="btn btn-sm" onClick={openSettingsModal}>
            Completar
          </button>
        </div>
      )}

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
            <p className="lead">Conecta tus proveedores de IA para empezar a grabar reuniones.</p>
          </div>
          <form className="settings-form" onSubmit={saveSettings}>
            <SettingsFields form={form} settings={settings} onChange={onChange} apiKeyOptional={false} onPickOutputDir={pickOutputDir} />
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
                    <div className="session-card-badges">
                      <StatusBadge status={session.status} />
                      {session.status === 'completed' && <EmbeddingsBadge status={session.embeddingsStatus} />}
                    </div>
                  </div>
                  <div className="session-meta">
                    <span><strong>Duración:</strong> {formatDuration(session.durationSeconds)}</span>
                  </div>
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
                    <button type="button" className="btn btn-sm btn-icon" title="Abrir carpeta" aria-label="Abrir carpeta" onClick={() => apiClient.openSessionFolder(session.id)}>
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
              <SettingsFields form={form} settings={settings} onChange={onChange} apiKeyOptional onPickOutputDir={pickOutputDir} />
              <div className="button-row button-row-end top-gap">
                <button type="button" className="btn" onClick={closeSettingsModal}>Cancelar</button>
                <button className="btn btn-primary" type="submit">Guardar cambios</button>
              </div>
            </form>
            {settings.version && <p className="app-version">Mayrilo Recall v{settings.version}</p>}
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
          pendingIndexCount={pendingIndexCount}
          indexingCount={indexingCount}
          onOpenSettings={openSettingsModal}
        />
      )}
    </main>
  );
}

export default HomePage;
