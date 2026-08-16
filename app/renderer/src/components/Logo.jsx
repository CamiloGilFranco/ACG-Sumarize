// Brand mark: a microphone resolving into shrinking summary lines —
// voice becoming a written résumé.
function Logo({ size = 22, strokeWidth = 1.75, className }) {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
    >
      <rect x="2.5" y="3.5" width="7" height="11" rx="3.5" stroke="currentColor" strokeWidth={strokeWidth} />
      <path d="M2 11.5a4 4 0 0 0 8 0" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" />
      <path d="M6 15.5v2.7" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" />
      <path d="M12.5 6.5H21" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" />
      <path d="M12.5 11.5H19" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" />
      <path d="M12.5 16.5H16.5" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" />
    </svg>
  );
}

export default Logo;
