import { requireTeacher } from '@/lib/auth';
import { boundedForm, ingestErrorResponse, ingestLesson, ingestLimit } from '@/lib/ingest';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  try {
    await requireTeacher();
  } catch {
    return Response.json({ error: 'Hãy đăng nhập với vai trò giảng viên.' }, { status: 403 });
  }
  try {
    const result = await ingestLesson(await boundedForm(request, ingestLimit));
    return Response.json(result, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    return ingestErrorResponse(error);
  }
}
