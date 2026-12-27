/** A refusal from our own server. `status` lets a screen react to one kind of refusal, such as 409. */
export class ApiError extends Error {
  readonly status: number;
  constructor(text: string, status: number) {
    super(text);
    this.name = 'ApiError';
    this.status = status;
  }
}

export async function api<T>(url: string, options?: RequestInit): Promise<T> {
  let r: Response;
  try {
    r = await fetch(url, { cache: 'no-store', ...options });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    throw new Error('Không kết nối được máy chủ. Hãy kiểm tra mạng rồi thử lại.');
  }
  let data;
  try {
    data = await r.json();
  } catch {
    throw new Error('Máy chủ chưa trả về dữ liệu. Hãy thử lại.');
  }
  if (!r.ok) throw new ApiError(data?.error || 'Yêu cầu chưa hoàn tất.', r.status);
  return data;
}
export function json(method: string, value: unknown): RequestInit {
  return { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value) };
}
export function message(e: unknown) {
  return e instanceof Error ? e.message : 'Không thể hoàn tất. Hãy thử lại.';
}
