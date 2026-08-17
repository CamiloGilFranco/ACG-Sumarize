const STATUS_MAP = {
  not_requested: { label: 'Sin indexar', tone: 'neutral' },
  indexing: { label: 'Indexando', tone: 'info', pulse: true },
  ready: { label: 'Indexada', tone: 'success' },
  error: { label: 'Error de índice', tone: 'danger' },
  stale: { label: 'Requiere reindexar', tone: 'warning' },
};

function EmbeddingsBadge({ status }) {
  const meta = STATUS_MAP[status] || STATUS_MAP.not_requested;
  return (
    <span className={`status-badge status-${meta.tone}`}>
      <span className={meta.pulse ? 'status-dot status-dot-pulse' : 'status-dot'} />
      {meta.label}
    </span>
  );
}

export default EmbeddingsBadge;
