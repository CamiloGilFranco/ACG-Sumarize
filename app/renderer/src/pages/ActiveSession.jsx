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

function Waveform({ level }) {
  const bars = Array.from({ length: 24 }).map((_, i) => {
    const strength = Math.max(0.15, Math.sin((i / 24) * Math.PI) * level * 1.8);
    const h = `${Math.round(10 + strength * 42)}px`;
    return <span key={i} className="wave-bar" style={{ height: h }} />;
  });
  return <div className="wave-row">{bars}</div>;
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
  }, [sessionId]);

  const stopSession = async () => {
    try {
      const audioPayload = await stopCaptureAndGetPayload();
      if (audioPayload) {
        await apiClient.saveSessionAudio({ sessionId, ...audioPayload });
      }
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
      'Cancelar la sesion eliminara la grabacion y todos sus datos. Esta accion no se puede deshacer.\n\nDeseas continuar?'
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
    return <main className="app-shell"><p>Cargando sesion...</p>{error && <p className="error">{error}</p>}</main>;
  }

  const isUploadedResource = session.ingestionMode === 'uploaded_resource';

  return (
    <main className="app-shell">
      <h1>Sesion activa</h1>
      {error && <p className="error">{error}</p>}
      <section className="card card-active">
        <p><strong>Nombre:</strong> {session.name}</p>
        <p><strong>Estado:</strong> {session.status}</p>
        <p><strong>Modo:</strong> {session.audioMode}</p>
        <p><strong>Proveedor:</strong> {session.providerUsed}</p>
        {session.micDeviceLabel && <p><strong>Microfono:</strong> {session.micDeviceLabel}</p>}
        {session.summaryContext && <p><strong>Contexto:</strong> {session.summaryContext}</p>}
        <p><strong>Duracion:</strong> {(session.status === 'recording' || session.status === 'paused') ? elapsed : session.durationSeconds || 0}s</p>
        {!isUploadedResource && <div className="mute-panel">
          <h3>Entradas de audio</h3>
          {muteState.micAvailable && (
            <div className="mute-row">
              <span>Microfono</span>
              <button type="button" className={muteState.micMuted ? 'toggle off' : 'toggle on'} onClick={toggleMic}>
                {muteState.micMuted ? 'Muted' : 'Live'}
              </button>
            </div>
          )}
          {muteState.systemAvailable && (
            <div className="mute-row">
              <span>Sistema</span>
              <button
                type="button"
                className={muteState.systemMuted ? 'toggle off' : 'toggle on'}
                onClick={toggleSystem}
              >
                {muteState.systemMuted ? 'Muted' : 'Live'}
              </button>
            </div>
          )}
          {session.audioMode === 'both' && muteState.systemMuted && (
            <p className="hint">
              El sistema esta muteado. Si aun se escucha, el sonido puede estar entrando por el microfono.
              Usa audifonos para aislar mejor ambas fuentes.
            </p>
          )}
        </div>}
        {!isUploadedResource && <Waveform level={level} />}
        {isUploadedResource && <p className="hint">Procesando recurso cargado. Esta sesion no captura audio en vivo.</p>}
        <div className="session-actions top-gap">
          <button type="button" onClick={() => navigate('/')}>Volver al inicio</button>
          {!isUploadedResource && session.status === 'recording' && <button type="button" onClick={pauseSession}>Pausar</button>}
          {!isUploadedResource && session.status === 'paused' && <button type="button" onClick={resumeSession}>Reanudar</button>}
          {!isUploadedResource && session.status === 'recording' && <button className="danger" type="button" onClick={stopSession}>Finalizar sesion</button>}
          {!isUploadedResource && session.status === 'paused' && <button className="danger" type="button" onClick={stopSession}>Finalizar sesion</button>}
          {(session.status === 'recording' || session.status === 'paused') && !isUploadedResource && (
            <button className="danger-outline" type="button" onClick={cancelSession}>Cancelar sesion</button>
          )}
          {isUploadedResource && session.status === 'processing' && (
            <button className="danger-outline" type="button" onClick={cancelSession}>Cancelar procesamiento</button>
          )}
          {session.status === 'error' && <button type="button" onClick={() => apiClient.retryProcessing(session.id)}>Reintentar procesamiento</button>}
          {session.status === 'completed' && <button type="button" onClick={() => navigate(`/session/${sessionId}/detail`)}>Ver detalle</button>}
        </div>
      </section>
    </main>
  );
}

export default ActiveSessionPage;
