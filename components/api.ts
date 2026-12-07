export async function api<T>(url: string, options?: RequestInit): Promise<T> {
  const r = await fetch(url, { cache: 'no-store', ...options });
  let data;
  try {
    data = await r.json();
  } catch {
    throw new Error('Máy chủ chưa trả về dữ liệu. Hãy thử lại.');
  }
  if (!r.ok) throw new Error(data.error || 'Yêu cầu chưa hoàn tất.');
  return data;
}
export function json(method: string, value: unknown): RequestInit {
  return { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value) };
}
export function message(e: unknown) {
  return e instanceof Error ? e.message : 'Không thể hoàn tất. Hãy thử lại.';
}
