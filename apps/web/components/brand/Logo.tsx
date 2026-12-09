/** FlowForge mark: three linked steps inside a rounded tile. */
export function LogoMark({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" className="logo-mark">
      <defs>
        <linearGradient id="ff-grad" x1="0" y1="0" x2="32" y2="32" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#8b5cf6" />
          <stop offset="0.55" stopColor="#6366f1" />
          <stop offset="1" stopColor="#f97316" />
        </linearGradient>
      </defs>
      <rect width="32" height="32" rx="9" fill="url(#ff-grad)" />
      <path d="M10 11.5h5.5a3 3 0 0 1 3 3v3a3 3 0 0 0 3 3H23" stroke="#fff" strokeWidth="2.2" fill="none" strokeLinecap="round" />
      <circle cx="9" cy="11.5" r="2.6" fill="#fff" />
      <circle cx="23" cy="20.5" r="2.6" fill="#fff" />
      <circle cx="18.5" cy="16" r="1.5" fill="#fff" opacity="0.75" />
    </svg>
  );
}

export function Logo() {
  return (
    <span className="logo">
      <LogoMark />
      <span className="logo-word">FlowForge</span>
    </span>
  );
}
