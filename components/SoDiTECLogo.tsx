/**
 * Official SoDiTEC Brand Mark (Deep Navy #0B3B66 rounded square, white medallion,
 * meridian globe rising above an open book) + geometric SoDiTEC / RoleFlip lockup.
 */
export function SoDiTECMark({ size = 30 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 40 40"
      fill="none"
      aria-hidden="true"
      style={{ flexShrink: 0, display: 'block' }}
    >
      <rect width="40" height="40" rx="9" fill="#0B3B66" />
      <circle cx="20" cy="20" r="15" fill="#FFFFFF" />
      {/* Meridian Globe */}
      <circle cx="20" cy="16.5" r="7.2" stroke="#0B3B66" strokeWidth="1.35" />
      <ellipse cx="20" cy="16.5" rx="3.5" ry="7.2" stroke="#0B3B66" strokeWidth="1.15" />
      <path d="M12.9 16.5H27.1" stroke="#0B3B66" strokeWidth="1.15" />
      <path d="M14.1 13.3H25.9" stroke="#0B3B66" strokeWidth="1" />
      <path d="M14.1 19.7H25.9" stroke="#0B3B66" strokeWidth="1" />
      {/* Open Book */}
      <path
        d="M10.5 27.2L13.2 21.8C15.8 21.8 18.2 22.6 20 24.1C21.8 22.6 24.2 21.8 26.8 21.8L29.5 27.2C26.4 26.6 22.8 27.1 20 28.6C17.2 27.1 13.6 26.6 10.5 27.2Z"
        fill="#FFFFFF"
        stroke="#0B3B66"
        strokeWidth="1.35"
        strokeLinejoin="round"
      />
      <path d="M20 24.1V28.5" stroke="#0B3B66" strokeWidth="1.2" />
    </svg>
  );
}
