import { noteDatabaseWrites, restoreDatabaseFromR2IfNeeded } from './db-cloud-sync';
import { AppError } from './store';
export async function route<T>(fn: () => Promise<T>) {
  try {
    await restoreDatabaseFromR2IfNeeded();
    return Response.json(await fn(), { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (err) {
    if (!(err instanceof AppError)) console.error('[RoleFlip]', err);
    const errorCode =
      err instanceof AppError
        ? undefined
        : (err as { code?: string } | null)?.code ||
          (err instanceof Error && err.name ? err.name : 'INTERNAL_ERROR');
    return Response.json(
      errorCode
        ? { error: 'Không thể hoàn tất yêu cầu. Vui lòng thử lại.', errorCode }
        : { error: err instanceof AppError ? err.message : 'Không thể hoàn tất yêu cầu. Vui lòng thử lại.' },
      { status: err instanceof AppError ? err.status : 500 },
    );
  } finally {
    noteDatabaseWrites();
  }
}
/** The reason to show the reader. Anything we did not write ourselves goes to the log instead. */
export function publicMessage(error: unknown, fallback: string): string {
  if (error instanceof AppError) return error.message;
  console.error('[RoleFlip]', error);
  return fallback;
}
export async function body(req: Request) {
  let value;
  try {
    value = await req.json();
  } catch {
    throw new AppError('Dữ liệu gửi lên chưa hợp lệ.');
  }
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new AppError('Dữ liệu gửi lên chưa hợp lệ.');
  return value;
}
export function field(v: unknown, max: number, label: string, optional = false) {
  if (typeof v !== 'string' || (!optional && !v.trim()) || v.trim().length > max)
    throw new AppError('Kiểm tra lại ' + label + '.');
  return v.trim();
}
export type Context = { params: Promise<{ id: string }> };
