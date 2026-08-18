import { useEffect, useState } from 'react';
import { apiClient } from '../services/apiClient';
import Icon from './Icon';

function UpdateBanner() {
  const [state, setState] = useState('idle');
  const [version, setVersion] = useState(null);
  const [progress, setProgress] = useState(0);
  const [errorMessage, setErrorMessage] = useState('');

  useEffect(() => {
    const offAvailable = apiClient.onUpdateAvailable((payload) => {
      setVersion(payload?.version || null);
      setState('available');
    });
    const offProgress = apiClient.onUpdateDownloadProgress((payload) => {
      setProgress(payload?.percent || 0);
      setState('downloading');
    });
    const offDownloaded = apiClient.onUpdateDownloaded((payload) => {
      setVersion(payload?.version || null);
      setState('downloaded');
    });
    const offError = apiClient.onUpdateError((payload) => {
      setErrorMessage(payload?.message || 'Ocurrió un error al actualizar.');
      setState('error');
    });

    return () => {
      offAvailable();
      offProgress();
      offDownloaded();
      offError();
    };
  }, []);

  if (state === 'idle') {
    return null;
  }

  const handleDownload = () => {
    apiClient.downloadUpdate();
  };

  const handleInstall = async () => {
    const result = await apiClient.installUpdate();
    if (result && result.ok === false) {
      setErrorMessage(result.error);
      setState('error');
    }
  };

  const handleDismiss = () => setState('idle');

  return (
    <div className="update-banner-wrap">
      <div className={`banner banner-update${state === 'error' ? ' banner-error' : ''}`}>
        <Icon name="download" size={18} />
        <div className="banner-update-body">
          {state === 'available' && (
            <>
              <strong>Nueva versión {version} disponible</strong>
              <button type="button" className="btn btn-sm" onClick={handleDownload}>
                Descargar
              </button>
            </>
          )}
          {state === 'downloading' && (
            <>
              <strong>Descargando actualización…</strong>
              <div className="update-progress-track">
                <div className="update-progress-fill" style={{ width: `${Math.round(progress)}%` }} />
              </div>
            </>
          )}
          {state === 'downloaded' && (
            <>
              <strong>Actualización {version} lista para instalar</strong>
              <button type="button" className="btn btn-sm btn-primary" onClick={handleInstall}>
                Reiniciar e instalar
              </button>
            </>
          )}
          {state === 'error' && <span>{errorMessage}</span>}
        </div>
        {state !== 'downloading' && (
          <button type="button" className="btn btn-icon btn-ghost" aria-label="Cerrar" onClick={handleDismiss}>
            <Icon name="close" size={14} />
          </button>
        )}
      </div>
    </div>
  );
}

export default UpdateBanner;
