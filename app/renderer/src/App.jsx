import { useEffect, useRef, useState } from 'react';
import './App.css';
import { apiClient } from './services/apiClient';

const initialForm = {
  provider: 'openai',
  apiKey: '',
  outputDir: '',
  language: 'es',
  transcriptionModel: 'whisper-1',
  summaryModel: 'gpt-4o-mini',
};

const initialSessionForm = {
  name: '',
  audioMode: 'both',
};

const initialCompatibility = {
  mic: false,
  system: false,
  both: false,
  reason: '',
};

function App() {
  const [pingResult, setPingResult] = useState(null);
  const [settings, setSettings] = useState(null);
  const [form, setForm] = useState(initialForm);
  const [statusMessage, setStatusMessage] = useState('');
  const [sessions, setSessions] = useState([]);
  const [sessionForm, setSessionForm] = useState(initialSessionForm);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [activeSessionId, setActiveSessionId] = useState('');
  const [activeSessionTick, setActiveSessionTick] = useState(0);
  const [error, setError] = useState('');
  const [captureCompatibility, setCaptureCompatibility] = useState(initialCompatibility);
  const activeSessionIdRef = useRef('');
  const mediaRecorderRef = useRef(null);
  const mediaChunksRef = useRef([]);
  const activeMediaStreamRef = useRef(null);
  const sourceStreamsRef = useRef([]);
  const audioMimeTypeRef = useRef('audio/webm');
  const audioContextRef = useRef(null);

  useEffect(() => {
    activeSessionIdRef.current = activeSessionId;
  }, [activeSessionId]);

  const loadSessions = async () => {
    const data = await apiClient.listSessions();
    setSessions(data);
  };

  useEffect(() => {
    const load = async () => {
      try {
        const [ping, existingSettings, defaults] = await Promise.all([
          apiClient.ping(),
          apiClient.getSettings(),
          apiClient.getSettingsDefaults(),
        ]);

        setPingResult(ping);
        setSettings(existingSettings);
        if (existingSettings) {
          await loadSessions();
        }

        if (!existingSettings && defaults) {
          setForm((prev) => ({ ...prev, ...defaults }));
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unknown IPC error');
      }
    };

    load();

    checkCaptureCompatibility();

    const unsubscribeTick = apiClient.onSessionRecordingTick((payload) => {
      if (payload?.sessionId === activeSessionIdRef.current) {
        setActiveSessionTick(payload.elapsedSeconds ?? 0);
      }
    });

    const unsubscribeStatus = apiClient.onSessionStatusChanged((payload) => {
      if (!payload?.sessionId) {
        return;
      }

      if (payload.sessionId === activeSessionIdRef.current && payload.status !== 'recording') {
        setActiveSessionId(payload.sessionId);
      }
      loadSessions();
    });

    const unsubscribeCompleted = apiClient.onProcessingCompleted((payload) => {
      if (payload?.sessionId === activeSessionIdRef.current) {
        setStatusMessage('Sesion finalizada y procesamiento completado.');
      }
      loadSessions();
    });

    return () => {
      unsubscribeTick();
      unsubscribeStatus();
      unsubscribeCompleted();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const checkCaptureCompatibility = () => {
    const hasMediaDevices = Boolean(navigator?.mediaDevices);
    const hasGetUserMedia = typeof navigator?.mediaDevices?.getUserMedia === 'function';
    const hasGetDisplayMedia = typeof navigator?.mediaDevices?.getDisplayMedia === 'function';
    const hasMediaRecorder = typeof window.MediaRecorder !== 'undefined';
    const hasAudioContext = typeof window.AudioContext !== 'undefined';

    const mic = hasMediaDevices && hasGetUserMedia && hasMediaRecorder;
    const system = hasMediaDevices && hasGetDisplayMedia && hasMediaRecorder;
    const both = mic && system && hasAudioContext;

    let reason = '';
    if (!hasMediaDevices) {
      reason = 'mediaDevices no disponible en este entorno';
    } else if (!hasMediaRecorder) {
      reason = 'MediaRecorder no disponible en este entorno';
    } else if (!hasGetDisplayMedia) {
      reason = 'Captura de pantalla/audio del sistema no disponible';
    }

    setCaptureCompatibility({ mic, system, both, reason });

    setSessionForm((prev) => {
      if (prev.audioMode === 'system' && !system) {
        return { ...prev, audioMode: mic ? 'mic' : 'both' };
      }
      if (prev.audioMode === 'both' && !both) {
        if (mic) {
          return { ...prev, audioMode: 'mic' };
        }
        if (system) {
          return { ...prev, audioMode: 'system' };
        }
      }
      return prev;
    });
  };

  const handleChange = (key) => (event) => {
    setForm((prev) => ({ ...prev, [key]: event.target.value }));
  };

  const isCloudProvider = form.provider === 'openai' || form.provider === 'anthropic';

  const handleSaveSettings = async (event) => {
    event.preventDefault();
    setError('');
    setStatusMessage('');

    try {
      await apiClient.testProvider(form);
      const saved = await apiClient.saveSettings(form);
      setSettings(saved);
      setIsSettingsOpen(false);
      await loadSessions();
      setStatusMessage('Configuracion guardada correctamente.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo guardar configuracion');
    }
  };

  const handleSessionChange = (key) => (event) => {
    setSessionForm((prev) => ({ ...prev, [key]: event.target.value }));
  };

  const openSettingsEditor = () => {
    if (settings) {
      setForm((prev) => ({
        ...prev,
        provider: settings.provider,
        outputDir: settings.outputDir,
        language: settings.language,
        transcriptionModel: settings.transcriptionModel,
        summaryModel: settings.summaryModel,
        apiKey: '',
      }));
    }
    setIsSettingsOpen(true);
  };

  const handleCreateSession = async (event) => {
    event.preventDefault();
    setError('');
    setStatusMessage('');

    try {
      const modeSupported =
        (sessionForm.audioMode === 'mic' && captureCompatibility.mic) ||
        (sessionForm.audioMode === 'system' && captureCompatibility.system) ||
        (sessionForm.audioMode === 'both' && captureCompatibility.both);

      if (!modeSupported) {
        throw new Error(
          `El modo ${sessionForm.audioMode} no esta disponible en este equipo. ${captureCompatibility.reason || ''}`.trim()
        );
      }

      await startLocalCapture(sessionForm.audioMode);
      const created = await apiClient.createSession(sessionForm);
      await apiClient.startRecording(created.id);
      setSessionForm(initialSessionForm);
      setActiveSessionId(created.id);
      setActiveSessionTick(0);
      await loadSessions();
      setStatusMessage('Sesion creada y grabacion iniciada.');
    } catch (err) {
      await stopLocalCaptureSilently();
      setError(err instanceof Error ? err.message : 'No se pudo crear la sesion');
    }
  };

  const handleStopSession = async () => {
    if (!activeSessionId) {
      return;
    }

    setError('');
    setStatusMessage('');

    try {
      await stopLocalCaptureAndSave(activeSessionId);
      await apiClient.stopRecording(activeSessionId);
      setStatusMessage('Sesion finalizada. Procesando resultados...');
      await loadSessions();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo finalizar la sesion');
    }
  };

  const handleRetryProcessing = async (sessionId) => {
    setError('');
    setStatusMessage('');
    try {
      await apiClient.retryProcessing(sessionId);
      setStatusMessage('Reprocesando sesion...');
      setActiveSessionId(sessionId);
      await loadSessions();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo reintentar el procesamiento');
    }
  };

  const openIfExists = async (targetPath, label) => {
    if (!targetPath) {
      setError(`No hay ${label} disponible para esta sesion.`);
      return;
    }
    setError('');
    const result = await apiClient.openPath(targetPath);
    if (!result?.ok) {
      setError(`No se pudo abrir ${label}. ${result?.message || ''}`.trim());
    }
  };

  const handleDeleteSession = async (session) => {
    const confirmed = window.confirm(
      `Vas a eliminar la sesion "${session.name}".\n\nEsta accion no se puede deshacer y borrara audio, transcript, resumen y metadatos.\n\nDeseas continuar?`
    );

    if (!confirmed) {
      return;
    }

    setError('');
    setStatusMessage('');
    try {
      await apiClient.deleteSession(session.id);
      if (activeSessionIdRef.current === session.id) {
        setActiveSessionId('');
        setActiveSessionTick(0);
      }
      await loadSessions();
      setStatusMessage('Sesion eliminada correctamente.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo eliminar la sesion');
    }
  };

  const activeSession = sessions.find((item) => item.id === activeSessionId);
  const activeSessionStatus = activeSession?.status;

  const combineAudioStreams = async (micStream, systemStream) => {
    const context = new AudioContext();
    const destination = context.createMediaStreamDestination();

    const micSource = context.createMediaStreamSource(micStream);
    micSource.connect(destination);

    const systemSource = context.createMediaStreamSource(systemStream);
    systemSource.connect(destination);

    const combinedStream = new MediaStream();
    destination.stream.getAudioTracks().forEach((track) => combinedStream.addTrack(track));
    return { combinedStream, context };
  };

  const stopAllSourceTracks = () => {
    sourceStreamsRef.current.forEach((sourceStream) => {
      sourceStream.getTracks().forEach((track) => track.stop());
    });
    sourceStreamsRef.current = [];
  };

  const buildCaptureError = (audioMode, err) => {
    const name = err?.name || 'Error';
    const message = err?.message || '';

    if (name === 'NotAllowedError') {
      return new Error('Permiso denegado para capturar audio. Habilita microfono/pantalla y reintenta.');
    }

    if (name === 'NotFoundError') {
      return new Error('No se encontro dispositivo de audio disponible.');
    }

    if (name === 'NotSupportedError' || message.toLowerCase().includes('not supported')) {
      return new Error(
        `Tu entorno no soporta este modo de captura (${audioMode}). Prueba con otro modo o reinicia la app.`
      );
    }

    return new Error(`No se pudo iniciar la captura (${audioMode}): ${name}${message ? ` - ${message}` : ''}`);
  };

  const pickRecorderOptions = () => {
    const candidates = [
      'audio/webm;codecs=opus',
      'audio/webm',
      'audio/ogg;codecs=opus',
      'audio/ogg',
    ];

    for (const mimeType of candidates) {
      if (window.MediaRecorder && window.MediaRecorder.isTypeSupported(mimeType)) {
        return { mimeType };
      }
    }

    return null;
  };

  const startLocalCapture = async (audioMode) => {
    if (!navigator?.mediaDevices) {
      throw new Error('El navegador interno no expone mediaDevices.');
    }

    if (typeof window.MediaRecorder === 'undefined') {
      throw new Error('MediaRecorder no esta disponible en este entorno.');
    }

    mediaChunksRef.current = [];
    sourceStreamsRef.current = [];

    let stream;
    let audioContext;

    try {
      if (audioMode === 'mic') {
        if (typeof navigator.mediaDevices.getUserMedia !== 'function') {
          throw new Error('getUserMedia no soportado');
        }
        const mic = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
        sourceStreamsRef.current = [mic];
        stream = mic;
      } else if (audioMode === 'system') {
        if (typeof navigator.mediaDevices.getDisplayMedia !== 'function') {
          throw new Error('getDisplayMedia no soportado');
        }
        const system = await navigator.mediaDevices.getDisplayMedia({ audio: true, video: true });
        const systemAudioTracks = system.getAudioTracks();
        if (!systemAudioTracks.length) {
          system.getTracks().forEach((track) => track.stop());
          throw new Error('No se capturo audio del sistema. Asegurate de marcar "Compartir audio".');
        }
        const audioOnlySystem = new MediaStream(systemAudioTracks);
        sourceStreamsRef.current = [system];
        stream = audioOnlySystem;
      } else {
        if (typeof navigator.mediaDevices.getUserMedia !== 'function') {
          throw new Error('getUserMedia no soportado');
        }
        if (typeof navigator.mediaDevices.getDisplayMedia !== 'function') {
          throw new Error('getDisplayMedia no soportado');
        }

        const mic = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
        const system = await navigator.mediaDevices.getDisplayMedia({ audio: true, video: true });
        const systemAudioTracks = system.getAudioTracks();
        if (!systemAudioTracks.length) {
          mic.getTracks().forEach((track) => track.stop());
          system.getTracks().forEach((track) => track.stop());
          throw new Error('No se capturo audio del sistema. Marca "Compartir audio" y reintenta.');
        }

        sourceStreamsRef.current = [mic, system];
        const audioOnlySystem = new MediaStream(systemAudioTracks);
        const combined = await combineAudioStreams(mic, audioOnlySystem);
        stream = combined.combinedStream;
        audioContext = combined.context;
      }
    } catch (err) {
      stopAllSourceTracks();
      throw buildCaptureError(audioMode, err);
    }

    if (!stream || stream.getAudioTracks().length === 0) {
      stopAllSourceTracks();
      throw new Error('No hay pistas de audio disponibles para grabar.');
    }

    activeMediaStreamRef.current = stream;
    audioContextRef.current = audioContext || null;

    let recorder;
    const recorderOptions = pickRecorderOptions();
    try {
      recorder = recorderOptions ? new MediaRecorder(stream, recorderOptions) : new MediaRecorder(stream);
      audioMimeTypeRef.current = recorder.mimeType || recorderOptions?.mimeType || 'audio/webm';
    } catch (err) {
      stopAllSourceTracks();
      if (audioContextRef.current) {
        audioContextRef.current.close();
        audioContextRef.current = null;
      }
      throw buildCaptureError(audioMode, err);
    }

    recorder.ondataavailable = (event) => {
      if (event.data && event.data.size > 0) {
        mediaChunksRef.current.push(event.data);
      }
    };

    recorder.onstop = () => {
      stopAllSourceTracks();

      if (audioContextRef.current) {
        audioContextRef.current.close();
        audioContextRef.current = null;
      }
    };

    mediaRecorderRef.current = recorder;
    recorder.start(1000);
  };

  const stopLocalCaptureSilently = async () => {
    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state !== 'inactive') {
      await new Promise((resolve) => {
        recorder.onstop = () => resolve();
        recorder.stop();
      });
    }

    stopAllSourceTracks();
    if (audioContextRef.current) {
      audioContextRef.current.close();
      audioContextRef.current = null;
    }
    mediaChunksRef.current = [];
    mediaRecorderRef.current = null;
    activeMediaStreamRef.current = null;
  };

  const blobToBase64 = async (blob) => {
    const dataUrl = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(reader.result);
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });

    if (typeof dataUrl !== 'string') {
      throw new Error('No se pudo convertir audio');
    }

    const parts = dataUrl.split(',');
    return parts[1] || '';
  };

  const stopLocalCaptureAndSave = async (sessionId) => {
    const recorder = mediaRecorderRef.current;
    if (!recorder) {
      return;
    }

    await new Promise((resolve) => {
      recorder.onstop = () => {
        stopAllSourceTracks();
        if (audioContextRef.current) {
          audioContextRef.current.close();
          audioContextRef.current = null;
        }
        resolve();
      };
      recorder.stop();
    });

    const audioBlob = new Blob(mediaChunksRef.current, {
      type: audioMimeTypeRef.current,
    });

    if (!audioBlob.size) {
      throw new Error('No se capturo audio. Verifica permisos y fuente de audio.');
    }

    const base64 = await blobToBase64(audioBlob);
    await apiClient.saveSessionAudio({
      sessionId,
      base64,
      mimeType: audioMimeTypeRef.current,
    });

    mediaChunksRef.current = [];
    mediaRecorderRef.current = null;
    activeMediaStreamRef.current = null;
  };

  return (
    <main className="app-shell">
      <h1>CallWhisper</h1>
      <p>Bootstrap inicial listo (Electron + React + Vite)</p>

      {error && <p className="error">Error de comunicacion: {error}</p>}
      {statusMessage && <p className="ok">{statusMessage}</p>}

      {!error && (
        <div className="ping-card">
          <h2>Estado IPC</h2>
          <p>
            <strong>Ping:</strong> {pingResult?.message ?? 'cargando...'}
          </p>
          <p>
            <strong>Timestamp:</strong> {pingResult?.timestamp ?? '-'}
          </p>
        </div>
      )}

      {!settings && (
        <section className="card">
          <h2>Configuracion inicial</h2>
          <p>Completa estos datos para habilitar nuevas sesiones.</p>

          <form className="settings-form" onSubmit={handleSaveSettings}>
            <label>
              Proveedor
              <select value={form.provider} onChange={handleChange('provider')}>
                <option value="openai">OpenAI</option>
                <option value="anthropic">Anthropic</option>
                <option value="ollama">Ollama</option>
                <option value="custom">Custom</option>
              </select>
            </label>

            {isCloudProvider && (
              <label>
                API key
                <input type="password" value={form.apiKey} onChange={handleChange('apiKey')} />
              </label>
            )}

            <label>
              Directorio de salida
              <input type="text" value={form.outputDir} onChange={handleChange('outputDir')} />
            </label>

            <label>
              Idioma
              <input type="text" value={form.language} onChange={handleChange('language')} />
            </label>

            <label>
              Modelo de transcripcion
              <input
                type="text"
                value={form.transcriptionModel}
                onChange={handleChange('transcriptionModel')}
              />
            </label>

            <label>
              Modelo de resumen
              <input type="text" value={form.summaryModel} onChange={handleChange('summaryModel')} />
            </label>

            <button type="submit">Guardar configuracion</button>
          </form>
        </section>
      )}

      {settings && (
        <section className="card">
          <h2>Home</h2>
          <p>Configuracion detectada. Ya puedes crear sesiones.</p>
          <div className="settings-inline-actions">
            <button type="button" onClick={openSettingsEditor}>
              Configuracion
            </button>
          </div>
          <ul>
            <li>
              <strong>Proveedor:</strong> {settings.provider}
            </li>
            <li>
              <strong>Salida:</strong> {settings.outputDir}
            </li>
            <li>
              <strong>Idioma:</strong> {settings.language}
            </li>
          </ul>

          <hr className="divider" />

          {isSettingsOpen && (
            <>
              <h3>Editar configuracion</h3>
              <form className="settings-form" onSubmit={handleSaveSettings}>
                <label>
                  Proveedor
                  <select value={form.provider} onChange={handleChange('provider')}>
                    <option value="openai">OpenAI</option>
                    <option value="anthropic">Anthropic</option>
                    <option value="ollama">Ollama</option>
                    <option value="custom">Custom</option>
                  </select>
                </label>

                {isCloudProvider && (
                  <label>
                    API key (dejar vacia para conservar la actual)
                    <input type="password" value={form.apiKey} onChange={handleChange('apiKey')} />
                  </label>
                )}

                <label>
                  Directorio de salida
                  <input type="text" value={form.outputDir} onChange={handleChange('outputDir')} />
                </label>

                <label>
                  Idioma
                  <input type="text" value={form.language} onChange={handleChange('language')} />
                </label>

                <label>
                  Modelo de transcripcion
                  <input
                    type="text"
                    value={form.transcriptionModel}
                    onChange={handleChange('transcriptionModel')}
                  />
                </label>

                <label>
                  Modelo de resumen
                  <input type="text" value={form.summaryModel} onChange={handleChange('summaryModel')} />
                </label>

                <div className="settings-inline-actions">
                  <button type="submit">Guardar cambios</button>
                  <button type="button" onClick={() => setIsSettingsOpen(false)}>
                    Cancelar
                  </button>
                </div>
              </form>
              <hr className="divider" />
            </>
          )}

          <h3>Nueva sesion</h3>
          <form className="settings-form" onSubmit={handleCreateSession}>
            <label>
              Nombre de la sesion
              <input type="text" value={sessionForm.name} onChange={handleSessionChange('name')} />
            </label>

            <label>
              Fuente de audio
              <select value={sessionForm.audioMode} onChange={handleSessionChange('audioMode')}>
                <option value="mic" disabled={!captureCompatibility.mic}>
                  Solo microfono {!captureCompatibility.mic ? '(no disponible)' : ''}
                </option>
                <option value="system" disabled={!captureCompatibility.system}>
                  Solo sistema {!captureCompatibility.system ? '(no disponible)' : ''}
                </option>
                <option value="both" disabled={!captureCompatibility.both}>
                  Microfono + sistema {!captureCompatibility.both ? '(no disponible)' : ''}
                </option>
              </select>
            </label>

            {(!captureCompatibility.system || !captureCompatibility.both) && (
              <p className="hint">
                En este equipo solo se garantiza `mic`. {captureCompatibility.reason}
              </p>
            )}

            <button type="submit">Iniciar nueva sesion</button>
          </form>

          <hr className="divider" />

          <h3>Sesiones recientes</h3>
          {sessions.length === 0 && <p>No hay sesiones creadas todavia.</p>}
          <div className="sessions-grid">
            {sessions.map((session) => (
              <article className="session-card" key={session.id}>
                <h4>{session.name}</h4>
                <p>
                  <strong>Estado:</strong> {session.status}
                </p>
                <p>
                  <strong>Modo:</strong> {session.audioMode}
                </p>
                <p>
                  <strong>Inicio:</strong> {new Date(session.startedAt).toLocaleString()}
                </p>
                <div className="session-actions">
                  <button type="button" onClick={() => setActiveSessionId(session.id)}>
                    Ver sesion
                  </button>
                  <button type="button" onClick={() => openIfExists(session.sessionDir, 'la carpeta')}>
                    Abrir carpeta
                  </button>
                  {session.status === 'completed' && (
                    <>
                      <button
                        type="button"
                        onClick={() => openIfExists(session.transcriptPath, 'la transcripcion')}
                      >
                        Abrir transcript
                      </button>
                      <button type="button" onClick={() => openIfExists(session.summaryPath, 'el resumen')}>
                        Abrir resumen
                      </button>
                    </>
                  )}
                  {session.status === 'error' && (
                    <button type="button" onClick={() => handleRetryProcessing(session.id)}>
                      Reintentar
                    </button>
                  )}
                  {session.status !== 'recording' && (
                    <button className="danger-outline" type="button" onClick={() => handleDeleteSession(session)}>
                      Eliminar
                    </button>
                  )}
                </div>
              </article>
            ))}
          </div>
        </section>
      )}

      {activeSession && (
        <section className="card card-active">
          <h2>Sesion activa</h2>
          <p>
            <strong>Nombre:</strong> {activeSession.name}
          </p>
          <p>
            <strong>Estado:</strong> {activeSessionStatus}
          </p>
          <p>
            <strong>Duracion:</strong> {activeSessionTick}s
          </p>

          {activeSessionStatus === 'error' && activeSession.errorMessage && (
            <p className="error-inline">
              <strong>Detalle:</strong> {activeSession.errorMessage}
            </p>
          )}

          {activeSessionStatus === 'recording' && (
            <button className="danger" type="button" onClick={handleStopSession}>
              Finalizar sesion
            </button>
          )}

          {(activeSessionStatus === 'completed' || activeSessionStatus === 'error') && (
            <div className="session-actions top-gap">
              <button type="button" onClick={() => openIfExists(activeSession.sessionDir, 'la carpeta')}>
                Abrir carpeta
              </button>
              <button type="button" onClick={() => openIfExists(activeSession.transcriptPath, 'la transcripcion')}>
                Abrir transcript
              </button>
              <button type="button" onClick={() => openIfExists(activeSession.summaryPath, 'el resumen')}>
                Abrir resumen
              </button>
              {activeSessionStatus === 'error' && (
                <button type="button" onClick={() => handleRetryProcessing(activeSession.id)}>
                  Reintentar procesamiento
                </button>
              )}
              {activeSessionStatus !== 'recording' && (
                <button className="danger-outline" type="button" onClick={() => handleDeleteSession(activeSession)}>
                  Eliminar sesion
                </button>
              )}
            </div>
          )}
        </section>
      )}
    </main>
  );
}

export default App;
