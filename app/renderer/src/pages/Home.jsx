import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { apiClient } from '../services/apiClient';
import { cancelCapture, startCapture } from '../services/recordingService';

const initialSettings = {
  provider: 'openai',
  apiKey: '',
  outputDir: '',
  language: 'es',
  transcriptionModel: 'whisper-1',
  summaryModel: 'gpt-4o-mini',
};

const initialSession = {
  name: '',
  audioMode: 'both',
  micDeviceId: '',
  micDeviceLabel: '',
  summaryContext: '',
};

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
      }));
    }
  };

  useEffect(() => {
    Promise.all([load(), loadDevices()]).catch((e) => setError(e.message));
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

  const saveSettings = async (event) => {
    event.preventDefault();
    setError('');
    setStatus('');
    try {
      await apiClient.testProvider(form);
      const saved = await apiClient.saveSettings(form);
      setSettings(saved);
      setShowSettings(false);
      setStatus('Configuracion guardada correctamente.');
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
        throw new Error('Selecciona un microfono para iniciar la sesion');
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
        throw new Error('El nombre de sesion es requerido');
      }
      if (!resourceFile?.path) {
        throw new Error('Selecciona un archivo de audio o video');
      }

      const created = await apiClient.createFromResource({
        name: sessionForm.name,
        resourcePath: resourceFile.path,
        summaryContext: sessionForm.summaryContext,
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
    const ok = window.confirm(`Eliminar sesion "${session.name}"? Esta accion no se puede deshacer.`);
    if (!ok) return;
    await apiClient.deleteSession(session.id);
    await load();
  };

  return (
    <main className="app-shell">
      <h1>CallWhisper</h1>
      {error && <p className="error">{error}</p>}
      {status && <p className="ok">{status}</p>}

      {!settings && (
        <section className="card">
          <h2>Configuracion inicial</h2>
          <form className="settings-form" onSubmit={saveSettings}>
            <label>Proveedor<select value={form.provider} onChange={onChange('provider')}><option value="openai">OpenAI</option><option value="anthropic">Anthropic</option><option value="ollama">Ollama</option><option value="custom">Custom</option></select></label>
            {isCloud && <label>API key<input type="password" value={form.apiKey} onChange={onChange('apiKey')} /></label>}
            <label>Directorio de salida<input type="text" value={form.outputDir} onChange={onChange('outputDir')} /></label>
            <label>Idioma<input type="text" value={form.language} onChange={onChange('language')} /></label>
            <label>Modelo transcripcion<input type="text" value={form.transcriptionModel} onChange={onChange('transcriptionModel')} /></label>
            <label>Modelo resumen<input type="text" value={form.summaryModel} onChange={onChange('summaryModel')} /></label>
            <button type="submit">Guardar configuracion</button>
          </form>
        </section>
      )}

      {settings && (
        <section className="card">
          <h2>Principal</h2>
          <div className="session-actions">
            <button type="button" onClick={() => setShowNewSessionModal(true)}>Nueva sesion</button>
            <button type="button" onClick={() => setShowUploadModal(true)}>Cargar recurso</button>
            <button type="button" onClick={() => setShowSettings((v) => !v)}>
              {showSettings ? 'Cerrar configuracion' : 'Configuracion'}
            </button>
          </div>

          {showSettings && (
            <form className="settings-form" onSubmit={saveSettings}>
              <label>Proveedor<select value={form.provider} onChange={onChange('provider')}><option value="openai">OpenAI</option><option value="anthropic">Anthropic</option><option value="ollama">Ollama</option><option value="custom">Custom</option></select></label>
              {isCloud && <label>API key (opcional si ya existe)<input type="password" value={form.apiKey} onChange={onChange('apiKey')} /></label>}
              <label>Directorio de salida<input type="text" value={form.outputDir} onChange={onChange('outputDir')} /></label>
              <label>Idioma<input type="text" value={form.language} onChange={onChange('language')} /></label>
              <label>Modelo transcripcion<input type="text" value={form.transcriptionModel} onChange={onChange('transcriptionModel')} /></label>
              <label>Modelo resumen<input type="text" value={form.summaryModel} onChange={onChange('summaryModel')} /></label>
              <button type="submit">Guardar cambios</button>
            </form>
          )}

          <hr className="divider" />

          <h3>Sesiones</h3>
          {sessions.length === 0 && <p>No hay sesiones.</p>}
          <div className="sessions-grid">
            {sessions.map((session) => (
              <article className="session-card" key={session.id}>
                <h4>{session.name}</h4>
                <p><strong>Estado:</strong> {session.status}</p>
                <p><strong>Duracion:</strong> {session.durationSeconds || 0}s</p>
                <div className="session-actions">
                  {session.status === 'recording' || session.status === 'paused' || session.status === 'processing' ? (
                    <button type="button" onClick={() => navigate(`/session/${session.id}/active`)}>Ir a sesion activa</button>
                  ) : (
                    <button type="button" onClick={() => navigate(`/session/${session.id}/detail`)}>Ver detalle</button>
                  )}
                  <button type="button" onClick={() => apiClient.openPath(session.sessionDir)}>Abrir carpeta</button>
                  {session.status === 'error' && (
                    <button
                      type="button"
                      onClick={async () => {
                        await apiClient.retryProcessing(session.id);
                        await load();
                      }}
                    >
                      Reintentar
                    </button>
                  )}
                  {session.status !== 'recording' && session.status !== 'paused' && (
                    <button className="danger-outline" type="button" onClick={() => removeSession(session)}>Eliminar</button>
                  )}
                </div>
              </article>
            ))}
          </div>
        </section>
      )}

      {showNewSessionModal && (
        <div className="modal-backdrop" onClick={() => setShowNewSessionModal(false)}>
          <section className="modal-card" onClick={(event) => event.stopPropagation()}>
            <h3>Nueva sesion</h3>
            <form className="settings-form" onSubmit={startSession}>
              <label>Nombre de la sesion<input type="text" value={sessionForm.name} onChange={onSessionChange('name')} /></label>
              <label>Fuente de audio<select value={sessionForm.audioMode} onChange={onSessionChange('audioMode')}><option value="mic">Solo microfono</option><option value="system">Solo sistema</option><option value="both">Microfono + sistema</option></select></label>
              {(sessionForm.audioMode === 'mic' || sessionForm.audioMode === 'both') && (
                <label>
                  Microfono
                  <select value={sessionForm.micDeviceId} onChange={onMicChange}>
                    {micDevices.map((device) => (
                      <option key={device.id} value={device.id}>{device.label}</option>
                    ))}
                  </select>
                </label>
              )}
              {(sessionForm.audioMode === 'system' || sessionForm.audioMode === 'both') && (
                <p className="hint">El audio del sistema se captura automaticamente por loopback.</p>
              )}
              <label>
                Contexto para el resumen (opcional)
                <textarea
                  className="text-area"
                  value={sessionForm.summaryContext || ''}
                  onChange={onSessionChange('summaryContext')}
                  placeholder="Ej: Reunion de seguimiento. Prioriza bloqueos, acuerdos y responsables."
                />
              </label>
              <div className="session-actions">
                <button type="button" onClick={() => loadDevices().catch((e) => setError(e.message))}>Actualizar dispositivos</button>
                <button type="button" onClick={() => setShowNewSessionModal(false)}>Cancelar</button>
                <button type="submit">Iniciar nueva sesion</button>
              </div>
            </form>
          </section>
        </div>
      )}

      {showUploadModal && (
        <div className="modal-backdrop" onClick={() => setShowUploadModal(false)}>
          <section className="modal-card" onClick={(event) => event.stopPropagation()}>
            <h3>Cargar recurso</h3>
            <form className="settings-form" onSubmit={submitResourceSession}>
              <label>
                Nombre de la sesion
                <input type="text" value={sessionForm.name} onChange={onSessionChange('name')} />
              </label>

              <label>
                Archivo de audio o video
                <div className="session-actions">
                  <button type="button" onClick={pickResource}>Seleccionar archivo</button>
                  <span>{resourceFile?.name || 'Ningun archivo seleccionado'}</span>
                </div>
              </label>

              <label>
                Contexto para el resumen (opcional)
                <textarea
                  className="text-area"
                  value={sessionForm.summaryContext || ''}
                  onChange={onSessionChange('summaryContext')}
                  placeholder="Ej: Reunion de seguimiento. Prioriza bloqueos, acuerdos y responsables."
                />
              </label>

              <div className="session-actions">
                <button type="button" onClick={() => setShowUploadModal(false)}>Cancelar</button>
                <button type="submit">Procesar recurso</button>
              </div>
            </form>
          </section>
        </div>
      )}
    </main>
  );
}

export default HomePage;
