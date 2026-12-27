/**
 * Official RoleFlip Brand Mark (Sâu Fein Mascot) & RoleFlip Lockup.
 * - Uses Sâu Fein as the official RoleFlip mascot & logo mark without any bounding box, paired with the
 *   RoleFlip wordmark. `icon-192.png` is `/fein-avatar/Fein-SoDiTEC.png` (1.5 MB) at the size shown here.
 */

export function RoleFlipMark({ size = 30 }: { size?: number }) {
  return (
    <img
      src="/brand/icon-192.png"
      alt="RoleFlip"
      width={size}
      height={size}
      style={{
        width: size,
        height: size,
        objectFit: 'contain',
        display: 'block',
        flexShrink: 0,
      }}
    />
  );
}

export function RoleFlipLockup({
  height = 28,
}: {
  height?: number;
  showSlogan?: boolean;
}) {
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
}: {
  height?: number;
  compact?: boolean;
  showSlogan?: boolean;
}) {
  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        userSelect: 'none',
      }}
    >
      <RoleFlipLockup height={Math.round(height * 0.96)} />
    </span>
  );
}
