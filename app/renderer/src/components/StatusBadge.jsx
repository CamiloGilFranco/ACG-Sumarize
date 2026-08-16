const STATUS_MAP = {
  created: { label: 'Creada', tone: 'neutral' },
  recording: { label: 'Grabando', tone: 'live', pulse: true },
  paused: { label: 'En pausa', tone: 'warning' },
  processing: { label: 'Procesando', tone: 'info', pulse: true },
  completed: { label: 'Completada', tone: 'success' },
  error: { label: 'Error', tone: 'danger' },
  cancelled: { label: 'Cancelada', tone: 'neutral' },
  deleted: { label: 'Eliminada', tone: 'neutral' },
};

function StatusBadge({ status }) {
  const meta = STATUS_MAP[status] || { label: status || 'Desconocido', tone: 'neutral' };
  return (
    <span className={`status-badge status-${meta.tone}`}>
      <span className={meta.pulse ? 'status-dot status-dot-pulse' : 'status-dot'} />
      {meta.label}
    </span>
  );
}

export default StatusBadge;
