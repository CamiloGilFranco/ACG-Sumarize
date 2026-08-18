const PATHS = {
  plus: 'M12 5v14M5 12h14',
  upload: 'M12 16V4M12 4l-5 5M12 4l5 5M5 20h14',
  gear: 'M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z M19.4 13.5c.1-.5.1-1 0-1.5l1.6-1.3-1.5-2.6-1.9.5a7 7 0 0 0-1.3-.8l-.3-2H10l-.3 2a7 7 0 0 0-1.3.8l-1.9-.5-1.5 2.6L6.6 12c-.1.5-.1 1 0 1.5L5 14.8l1.5 2.6 1.9-.5c.4.3.8.6 1.3.8l.3 2h4l.3-2c.5-.2.9-.5 1.3-.8l1.9.5 1.5-2.6-1.6-1.3Z',
  folder: 'M4 6.5A1.5 1.5 0 0 1 5.5 5H10l2 2h6.5A1.5 1.5 0 0 1 20 8.5v9A1.5 1.5 0 0 1 18.5 19h-13A1.5 1.5 0 0 1 4 17.5v-11Z',
  trash: 'M5 7h14M10 11v6M14 11v6M6 7l1 12.5A1.5 1.5 0 0 0 8.5 21h7a1.5 1.5 0 0 0 1.5-1.5L18 7M9 7V4.5A1.5 1.5 0 0 1 10.5 3h3A1.5 1.5 0 0 1 15 4.5V7',
  refresh: 'M4 10a8 8 0 0 1 14.5-4.6M20 5v5h-5M20 14a8 8 0 0 1-14.5 4.6M4 19v-5h5',
  close: 'M6 6l12 12M18 6 6 18',
  arrowLeft: 'M19 12H5M5 12l6-6M5 12l6 6',
  play: 'M8 5.5v13l11-6.5-11-6.5Z',
  pause: 'M8 5.5h3v13H8zM13 5.5h3v13h-3z',
  stop: 'M6.5 6.5h11v11h-11z',
  mic: 'M12 15.5a3.5 3.5 0 0 0 3.5-3.5V7a3.5 3.5 0 0 0-7 0v5a3.5 3.5 0 0 0 3.5 3.5Z M6.5 11.5a5.5 5.5 0 0 0 11 0M12 17v3.2M9.2 20.2h5.6',
  monitor: 'M4 5.5h16v10.5H4zM9 20h6M12 16v4',
  chevronDown: 'm6 9 6 6 6-6',
  check: 'm5 12.5 4.5 4.5L19 7',
  alert: 'M12 9v4.5M12 16.5h.01M10.6 4.3 2.9 18a1.6 1.6 0 0 0 1.4 2.4h15.4a1.6 1.6 0 0 0 1.4-2.4L13.4 4.3a1.6 1.6 0 0 0-2.8 0Z',
  file: 'M7 3.5h7l4 4V20a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4.5a1 1 0 0 1 1-1Z M13.5 3.5V8H18',
  chat: 'M4 5.5h16v10.5H9l-3.5 3.5V16H4Z M8 9.5h8M8 12.5h5',
  send: 'M4 12 20 4l-6 16-2.5-7L4 12Z',
  download: 'M12 4v12M12 16l-5-5M12 16l5-5M5 20h14',
};

function Icon({ name, size = 18, strokeWidth = 1.75, className, ...rest }) {
  const d = PATHS[name];
  if (!d) return null;
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...rest}
    >
      <path d={d} />
    </svg>
  );
}

export default Icon;
