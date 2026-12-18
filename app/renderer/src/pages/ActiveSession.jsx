import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { apiClient } from '../services/apiClient';
import {
  getAudioLevel,
  getCaptureState,
  getMuteState,
  pauseCapture,
  resumeCapture,
  cancelCapture,
  setMicMuted,
  setSystemMuted,
  stopCaptureAndGetPayload,
} from '../services/recordingService';
import Icon from '../components/Icon';
import StatusBadge from '../components/StatusBadge';

function Waveform({ level }) {
  const bars = Array.from({ length: 32 }).map((_, i) => {
    const strength = Math.max(0.15, Math.sin((i / 32) * Math.PI) * level * 1.8);
    const h = `${Math.round(6 + strength * 44)}px`;
    return <span key={i} className="wave-bar" style={{ height: h }} />;
  });
  return <div className="wave-row">{bars}</div>;
}

function formatElapsed(totalSeconds) {
  const seconds = Math.max(0, Math.floor(totalSeconds || 0));
  const m = Math.floor(seconds / 60).toString().padStart(2, '0');
  const s = (seconds % 60).toString().padStart(2, '0');
  return `${m}:${s}`;
}

function ActiveSessionPage() {
  const { sessionId } = useParams();
  const navigate = useNavigate();
  const [session, setSession] = useState(null);
  const [error, setError] = useState('');
  const [level, setLevel] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [muteState, setMuteState] = useState({
    mode: '',
    micAvailable: false,
    systemAvailable: false,
    micMuted: false,
    systemMuted: false,
    isPaused: false,
  });

  const refresh = async () => {
    const data = await apiClient.getSessionById(sessionId);
    setSession(data);
  };

  useEffect(() => {
    // Carga inicial de datos: refresh es asincrona y solo actualiza el estado cuando llega la
    // respuesta, que es justo el uso que la regla permite; la regla no puede verlo a traves de la funcion.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    refresh().catch((e) => setError(e.message));

    const levelInterval = window.setInterval(() => {
      const captureState = getCaptureState();
      setLevel(captureState.isPaused ? 0 : getAudioLevel());
      setMuteState(getMuteState());
    }, 80);

    const offStatus = apiClient.onSessionStatusChanged((payload) => {
      if (payload?.sessionId === sessionId) {
        refresh().catch(() => {});
      }
    });
    const offTick = apiClient.onSessionRecordingTick((payload) => {
      if (payload?.sessionId === sessionId) {
        setElapsed(payload.elapsedSeconds || 0);
      }
    });
    const offDone = apiClient.onProcessingCompleted((payload) => {
      if (payload?.sessionId === sessionId) {
        navigate(`/session/${sessionId}/detail`);
      }
    });

    return () => {
      window.clearInterval(levelInterval);
      offStatus();
      offTick();
      offDone();
    };
    // Solo debe re-suscribirse al cambiar de sesion; refresh se recrea en cada render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId]);

  const stopSession = async () => {
    try {
      // El audio ya se fue escribiendo en disco durante la grabacion; aqui solo se espera a que
      // llegue el ultimo fragmento y se registra el archivo en la sesion.
      const audioPayload = await stopCaptureAndGetPayload();
      await apiClient.finalizeSessionAudio({ sessionId, mimeType: audioPayload?.mimeType });
      await apiClient.stopRecording(sessionId);
      await refresh();
    } catch (e) {
      setError(e.message);
    }
  };

  const pauseSession = async () => {
    try {
      pauseCapture();
      await apiClient.pauseRecording(sessionId);
      await refresh();
    } catch (e) {
      setError(e.message);
    }
  };

  const resumeSession = async () => {
    try {
      resumeCapture();
      await apiClient.resumeRecording(sessionId);
      await refresh();
    } catch (e) {
      setError(e.message);
    }
  };

  const cancelSession = async () => {
    const confirmed = window.confirm(
      'Cancelar la sesión eliminará la grabación y todos sus datos. Esta acción no se puede deshacer.\n\n¿Deseas continuar?'
    );
    if (!confirmed) {
      return;
    }

    try {
      await cancelCapture();
      await apiClient.cancelSession(sessionId);
      navigate('/');
    } catch (e) {
      setError(e.message);
    }
  };

  const toggleMic = () => {
    setMicMuted(!muteState.micMuted);
    setMuteState(getMuteState());
  };

  const toggleSystem = () => {
    setSystemMuted(!muteState.systemMuted);
    setMuteState(getMuteState());
  };

  if (!session) {
    return (
      <main className="app-shell">
        <div className="loading-row"><span className="spinner" />Cargando sesión…</div>
        {error && <p className="banner banner-error"><Icon name="alert" size={16} />{error}</p>}
      </main>
    );
  }

  const isUploadedResource = session.ingestionMode === 'uploaded_resource';
  const isLive = session.status === 'recording' || session.status === 'paused';
  const displaySeconds = isLive ? elapsed : session.durationSeconds || 0;

  return (
    <main className="app-shell">
      <header className="topbar">
        <div className="brand">
          <button type="button" className="btn btn-icon" aria-label="Volver al inicio" onClick={() => navigate('/')}>
            <Icon name="arrowLeft" size={16} />
          </button>
          <div className="brand-text">
            <span className="eyebrow">Mayrilo Recall</span>
            <h1 style={{ fontSize: '1.1rem' }}>Sesión activa</h1>
          </div>
        </div>
      </header>

      {error && <p className="banner banner-error"><Icon name="alert" size={16} />{error}</p>}

      <section className="card card-active">
        <div className="card-header">
          <h2 style={{ fontSize: '1.2rem' }}>{session.name}</h2>
          <StatusBadge status={session.status} />
        </div>

        <div className="timer-display">
          <span className="timer-value">{formatElapsed(displaySeconds)}</span>
        </div>

        <div className="session-info-grid">
          <div className="info-item">
            <span className="info-label">Modo</span>
            <span className="info-value">{session.audioMode}</span>
          </div>
          <div className="info-item">
            <span className="info-label">Proveedor</span>
            <span className="info-value">{session.providerUsed}</span>
          </div>
          {session.micDeviceLabel && (
            <div className="info-item">
              <span className="info-label">Micrófono</span>
              <span className="info-value">{session.micDeviceLabel}</span>
            </div>
          )}
          {session.summaryContext && (
            <div className="info-item info-item-wide">
              <span className="info-label">Contexto</span>
              <span className="info-value">{session.summaryContext}</span>
            </div>
          )}
        </div>

        {!isUploadedResource && (
          <div className="mute-panel">
            <h3>Entradas de audio</h3>
            {muteState.micAvailable && (
              <div className="mute-row">
                <span className="mute-row-label"><Icon name="mic" size={16} />Micrófono</span>
                <button
                  type="button"
                  className={muteState.micMuted ? 'switch off' : 'switch on'}
                  role="switch"
                  aria-checked={!muteState.micMuted}
                  aria-label="Micrófono activo"
                  onClick={toggleMic}
                />
              </div>
            )}
            {muteState.systemAvailable && (
              <div className="mute-row">
                <span className="mute-row-label"><Icon name="monitor" size={16} />Sistema</span>
                <button
                  type="button"
                  className={muteState.systemMuted ? 'switch off' : 'switch on'}
                  role="switch"
                  aria-checked={!muteState.systemMuted}
                  aria-label="Sistema activo"
                  onClick={toggleSystem}
                />
              </div>
            )}
            {session.audioMode === 'both' && muteState.systemMuted && (
              <p className="hint top-gap">
                <Icon name="alert" size={15} />
                El sistema está muteado. Si aún se escucha, el sonido puede estar entrando por el micrófono.
                Usa audífonos para aislar mejor ambas fuentes.
              </p>
            )}
          </div>
        )}

        {!isUploadedResource && <Waveform level={level} />}
        {isUploadedResource && (
          <p className="hint top-gap">
            <Icon name="file" size={15} />
            Procesando recurso cargado. Esta sesión no captura audio en vivo.
          </p>
        )}

        <div className="button-row top-gap">
          {!isUploadedResource && session.status === 'recording' && (
            <button type="button" className="btn" onClick={pauseSession}>
              <Icon name="pause" size={16} />
              Pausar
            </button>
          )}
          {!isUploadedResource && session.status === 'paused' && (
            <button type="button" className="btn btn-primary" onClick={resumeSession}>
              <Icon name="play" size={16} />
              Reanudar
            </button>
          )}
          {!isUploadedResource && (session.status === 'recording' || session.status === 'paused') && (
            <button className="btn btn-danger" type="button" onClick={stopSession}>
              <Icon name="stop" size={16} />
              Finalizar sesión
            </button>
          )}
          {(session.status === 'recording' || session.status === 'paused') && !isUploadedResource && (
            <button className="btn btn-danger-outline" type="button" onClick={cancelSession}>
              <Icon name="close" size={16} />
              Cancelar sesión
            </button>
          )}
          {isUploadedResource && session.status === 'processing' && (
            <button className="btn btn-danger-outline" type="button" onClick={cancelSession}>
              <Icon name="close" size={16} />
              Cancelar procesamiento
            </button>
          )}
          {session.status === 'error' && (
            <button type="button" className="btn btn-primary" onClick={() => apiClient.retryProcessing(session.id)}>
              <Icon name="refresh" size={16} />
              Reintentar procesamiento
            </button>
          )}
          {session.status === 'completed' && (
            <button type="button" className="btn btn-primary" onClick={() => navigate(`/session/${sessionId}/detail`)}>
              Ver detalle
            </button>
          )}
        </div>
      </section>
    </main>
  );
}

export default ActiveSessionPage;
