export function publicOrigin(): string {
  return (process.env.PUBLIC_ORIGIN || 'http://127.0.0.1:3000').trim().replace(/\/+$/, '');
}
