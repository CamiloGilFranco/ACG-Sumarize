import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { apiClient } from '../services/apiClient';

function SessionDetailPage() {
  const { sessionId } = useParams();
  const navigate = useNavigate();
  const [session, setSession] = useState(null);
  const [transcript, setTranscript] = useState('');
  const [summary, setSummary] = useState('');
  const [audioSrc, setAudioSrc] = useState('');
  const [error, setError] = useState('');

  const refresh = async () => {
    const item = await apiClient.getSessionById(sessionId);
    setSession(item);
    if (!item) {
      return;
    }
    const safeReadText = async (targetPath) => {
      if (!targetPath) return '';
      try {
        return await apiClient.readTextFile(targetPath);
      } catch (readError) {
        const message = String(readError?.message || readError);
        if (message.includes('No handler registered for')) {
          throw new Error('Falta registrar canales IPC nuevos. Reinicia completamente npm run dev.');
        }
        throw readError;
      }
    };

    const safeReadAudio = async (targetPath) => {
      if (!targetPath) return '';
      try {
        return await apiClient.readAudioDataUrl(targetPath);
      } catch (readError) {
        const message = String(readError?.message || readError);
        if (message.includes('No handler registered for')) {
          throw new Error('Falta registrar canales IPC nuevos. Reinicia completamente npm run dev.');
        }
        throw readError;
      }
    };

    const [t, s, a] = await Promise.all([
      safeReadText(item.transcriptPath),
      safeReadText(item.summaryPath),
      safeReadAudio(item.audioPath),
    ]);
    setTranscript(t || '');
    setSummary(s || '');
    setAudioSrc(a || '');
  };

  useEffect(() => {
    refresh().catch((e) => setError(e.message));
  }, [sessionId]);

  const remove = async () => {
    if (!session) return;
    const ok = window.confirm(`Eliminar sesion "${session.name}"? Esta accion no se puede deshacer.`);
    if (!ok) return;
    await apiClient.deleteSession(session.id);
    navigate('/');
  };

  if (!session) {
    return <main className="app-shell"><p>Cargando detalle...</p>{error && <p className="error">{error}</p>}</main>;
  }

  return (
    <main className="app-shell">
      <h1>Detalle de sesion</h1>
      {error && <p className="error">{error}</p>}
      <section className="card">
        <p><strong>Nombre:</strong> {session.name}</p>
        <p><strong>Estado:</strong> {session.status}</p>
        <p><strong>Duracion:</strong> {session.durationSeconds || 0}s</p>
        <p><strong>Modo:</strong> {session.audioMode}</p>
        <p><strong>Proveedor:</strong> {session.providerUsed}</p>
        {session.ingestionMode && <p><strong>Origen:</strong> {session.ingestionMode === 'uploaded_resource' ? 'Archivo cargado' : 'Captura en vivo'}</p>}
        {session.micDeviceLabel && <p><strong>Microfono:</strong> {session.micDeviceLabel}</p>}
        {session.summaryContext && <p><strong>Contexto solicitado:</strong> {session.summaryContext}</p>}
        <div className="session-actions top-gap">
          <button type="button" onClick={() => navigate('/')}>Volver al inicio</button>
          <button type="button" onClick={() => apiClient.openPath(session.sessionDir)}>Abrir carpeta</button>
          {session.status === 'error' && <button type="button" onClick={() => apiClient.retryProcessing(session.id)}>Reintentar</button>}
          <button className="danger-outline" type="button" onClick={remove}>Eliminar sesion</button>
        </div>
      </section>

      <section className="card">
        <h3>Grabacion</h3>
        {audioSrc ? <audio controls src={audioSrc} className="audio-player" /> : <p>Audio no disponible</p>}
      </section>

      <section className="card">
        <h3>Transcripcion</h3>
        <pre className="text-panel">{transcript || 'Sin transcripcion disponible.'}</pre>
      </section>

      <section className="card">
        <h3>Resumen</h3>
        <pre className="text-panel">{summary || 'Sin resumen disponible.'}</pre>
      </section>
    </main>
  );
}

export default SessionDetailPage;
