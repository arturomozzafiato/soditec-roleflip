/**
 * Returns the path only when it stays on this site. Browsers drop tabs and line breaks inside a URL, so
 * "/<tab>/evil.example" would otherwise open another website.
 */
export function safeNextPath(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const path = raw.trim();
  if (path.length > 300 || !path.startsWith('/') || /[\u0000-\u001f\u007f\\]/.test(path)) return null;
  try {
    const base = 'https://roleflip.invalid';
    const url = new URL(path, base);
    return url.origin === base ? url.pathname + url.search + url.hash : null;
  } catch {
    return null;
  }
}