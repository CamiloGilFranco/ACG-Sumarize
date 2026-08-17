import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { apiClient } from '../services/apiClient';
import Icon from '../components/Icon';
import StatusBadge from '../components/StatusBadge';
import EmbeddingsBadge from '../components/EmbeddingsBadge';
import Markdown from '../components/Markdown';
import ChatWidget from '../components/ChatWidget';
import { formatDuration } from '../utils/format';

function SessionDetailPage() {
  const { sessionId } = useParams();
  const navigate = useNavigate();
  const [session, setSession] = useState(null);
  const [transcript, setTranscript] = useState('');
  const [summary, setSummary] = useState('');
  const [audioSrc, setAudioSrc] = useState('');
  const [error, setError] = useState('');
  const [reindexing, setReindexing] = useState(false);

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

    const offEmbeddingsStatus = apiClient.onSessionEmbeddingsStatusChanged((payload) => {
      if (payload?.sessionId !== sessionId) return;
      setSession((prev) => (prev ? { ...prev, embeddingsStatus: payload.status, embeddingsError: payload.error } : prev));
    });
    const offEmbeddingsModelChanged = apiClient.onSettingsEmbeddingsModelChanged(() => {
      refresh().catch(() => {});
    });

    return () => {
      offEmbeddingsStatus();
      offEmbeddingsModelChanged();
    };
  }, [sessionId]);

  const remove = async () => {
    if (!session) return;
    const ok = window.confirm(`Eliminar sesión "${session.name}"? Esta acción no se puede deshacer.`);
    if (!ok) return;
    await apiClient.deleteSession(session.id);
    navigate('/');
  };

  const reindex = async () => {
    setReindexing(true);
    setError('');
    try {
      await apiClient.reindexSessionEmbeddings(sessionId);
    } catch (e) {
      setError(e.message);
    } finally {
      setReindexing(false);
    }
  };

  if (!session) {
    return (
      <main className="app-shell">
        <div className="loading-row"><span className="spinner" />Cargando detalle…</div>
        {error && <p className="banner banner-error"><Icon name="alert" size={16} />{error}</p>}
      </main>
    );
  }

  const embeddingsActionLabel =
    session.embeddingsStatus === 'error' || session.embeddingsStatus === 'stale' ? 'Reintentar indexación' : 'Indexar para el chat';

  return (
    <main className="app-shell">
      <header className="topbar">
        <div className="brand">
          <button type="button" className="btn btn-icon" aria-label="Volver al inicio" onClick={() => navigate('/')}>
            <Icon name="arrowLeft" size={16} />
          </button>
          <div className="brand-text">
            <span className="eyebrow">Adcagi Resume</span>
            <h1 style={{ fontSize: '1.1rem' }}>Detalle de sesión</h1>
          </div>
        </div>
      </header>

      {error && <p className="banner banner-error"><Icon name="alert" size={16} />{error}</p>}

      <section className="card">
        <div className="card-header">
          <h2 style={{ fontSize: '1.2rem' }}>{session.name}</h2>
          <StatusBadge status={session.status} />
        </div>

        <div className="session-info-grid">
          <div className="info-item">
            <span className="info-label">Duración</span>
            <span className="info-value">{formatDuration(session.durationSeconds)}</span>
          </div>
          <div className="info-item">
            <span className="info-label">Modo</span>
            <span className="info-value">{session.audioMode}</span>
          </div>
          <div className="info-item">
            <span className="info-label">Proveedor</span>
            <span className="info-value">{session.providerUsed}</span>
          </div>
          {session.ingestionMode && (
            <div className="info-item">
              <span className="info-label">Origen</span>
              <span className="info-value">{session.ingestionMode === 'uploaded_resource' ? 'Archivo cargado' : 'Captura en vivo'}</span>
            </div>
          )}
          {session.micDeviceLabel && (
            <div className="info-item">
              <span className="info-label">Micrófono</span>
              <span className="info-value">{session.micDeviceLabel}</span>
            </div>
          )}
          {session.summaryContext && (
            <div className="info-item info-item-wide">
              <span className="info-label">Contexto solicitado</span>
              <span className="info-value">{session.summaryContext}</span>
            </div>
          )}
        </div>

        {session.status === 'completed' && (
          <div className="mute-row">
            <span className="mute-row-label">
              <Icon name="chat" size={16} />
              Índice del chat
            </span>
            <div className="button-row" style={{ alignItems: 'center' }}>
              <EmbeddingsBadge status={session.embeddingsStatus} />
              {session.embeddingsStatus !== 'indexing' && session.embeddingsStatus !== 'ready' && (
                <button type="button" className="btn btn-sm" onClick={reindex} disabled={reindexing}>
                  <Icon name="refresh" size={14} />
                  {reindexing ? 'Indexando…' : embeddingsActionLabel}
                </button>
              )}
              {session.embeddingsStatus === 'ready' && (
                <button type="button" className="btn btn-sm btn-ghost" onClick={reindex} disabled={reindexing}>
                  <Icon name="refresh" size={14} />
                  {reindexing ? 'Indexando…' : 'Reindexar'}
                </button>
              )}
            </div>
          </div>
        )}

        <div className="button-row top-gap">
          <button type="button" className="btn" onClick={() => apiClient.openPath(session.sessionDir)}>
            <Icon name="folder" size={15} />
            Abrir carpeta
          </button>
          {session.status === 'error' && (
            <button type="button" className="btn" onClick={() => apiClient.retryProcessing(session.id)}>
              <Icon name="refresh" size={15} />
              Reintentar
            </button>
          )}
          <button className="btn btn-danger-outline" type="button" onClick={remove}>
            <Icon name="trash" size={15} />
            Eliminar sesión
          </button>
        </div>
      </section>

      <section className="card">
        <h3>Grabación</h3>
        {audioSrc ? (
          <audio controls src={audioSrc} className="audio-player top-gap" />
        ) : (
          <p className="hint top-gap">
            <Icon name="alert" size={15} />
            Audio no disponible
          </p>
        )}
      </section>

      <section className="card">
        <h3>Transcripción</h3>
        <div className="text-panel top-gap">
          <Markdown content={transcript} emptyLabel="Sin transcripción disponible." />
        </div>
      </section>

      <section className="card">
        <h3>Resumen</h3>
        <div className="text-panel top-gap">
          <Markdown content={summary} emptyLabel="Sin resumen disponible." />
        </div>
      </section>

      {session.status === 'completed' && (
        <ChatWidget
          scope="session"
          sessionId={session.id}
          sessionName={session.name}
          embeddingsReady={session.embeddingsStatus === 'ready'}
          embeddingsStatusHint={session.embeddingsStatus}
        />
      )}
    </main>
  );
}

export default SessionDetailPage;
