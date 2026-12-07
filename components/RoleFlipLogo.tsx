/**
 * Official RoleFlip Brand Mark & `SoDiTEC × RoleFlip` Co-Brand Lockup.
 * - Preserves 100% of the original SoDiTEC logo (`/brand/logo-horizontal-crop.png`) untouched.
 * - Pairs it beside a balanced `×` co-brand divider and the official RoleFlip vector emblem + wordmark.
 */

export function RoleFlipMark({ size = 30 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 256 256"
      fill="none"
      aria-hidden="true"
      style={{ flexShrink: 0, display: 'block' }}
    >
      <defs>
        <linearGradient id="rfBrandGrad" x1="0" y1="0" x2="256" y2="256" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#003366" />
          <stop offset="100%" stopColor="#0284C7" />
        </linearGradient>
      </defs>
      <rect x="10" y="10" width="236" height="236" rx="56" fill="url(#rfBrandGrad)" />
      <circle cx="128" cy="128" r="93" fill="#FFFFFF" />
      <path
        d="M 71 109 A 60 60 0 0 1 185 109"
        stroke="#003366"
        strokeWidth="14"
        strokeLinecap="round"
      />
      <polygon points="192,119 170,106 189,94" fill="#003366" />
      <path
        d="M 185 147 A 60 60 0 0 1 71 147"
        stroke="#0284C7"
        strokeWidth="14"
        strokeLinecap="round"
      />
      <polygon points="64,137 86,150 67,162" fill="#0284C7" />
      <rect x="105" y="113" width="10" height="30" rx="5" fill="#0284C7" />
      <rect x="123" y="102" width="10" height="52" rx="5" fill="#003366" />
      <rect x="141" y="113" width="10" height="30" rx="5" fill="#0284C7" />
    </svg>
  );
}

export function RoleFlipLockup({ height = 28 }: { height?: number }) {
  const fontSize = Math.round(height * 0.72);
  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: Math.max(6, Math.round(height * 0.24)),
        lineHeight: 1,
      }}
    >
      <RoleFlipMark size={height} />
      <span
        style={{
          fontWeight: 800,
          fontSize: `${fontSize}px`,
          letterSpacing: '-0.03em',
          color: '#003366',
          fontFamily: "'Be Vietnam Pro', system-ui, -apple-system, sans-serif",
          whiteSpace: 'nowrap',
        }}
      >
        Role<span style={{ color: '#0284C7' }}>Flip</span>
      </span>
    </span>
  );
}

export function SoDiTECxRoleFlipBrand({
  height = 30,
  compact = false,
}: {
  height?: number;
  compact?: boolean;
}) {
  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: compact ? 8 : 11,
        userSelect: 'none',
      }}
    >
      <img
        src="/brand/logo-horizontal-crop.png"
        alt="SoDiTEC"
        style={{
          height,
          width: 'auto',
          objectFit: 'contain',
          display: 'block',
        }}
      />
      <span
        aria-hidden="true"
        style={{
          fontSize: `${Math.max(12, Math.round(height * 0.5))}px`,
          fontWeight: 500,
          color: '#94a3b8',
          lineHeight: 1,
        }}
      >
        ×
      </span>
      <RoleFlipLockup height={Math.round(height * 0.92)} />
    </span>
  );
}
