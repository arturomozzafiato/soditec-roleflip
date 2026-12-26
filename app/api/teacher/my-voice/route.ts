import { currentUser, requireTeacher } from '@/lib/auth';
import { route } from '@/lib/http';
import { boundedForm, IngestError } from '@/lib/ingest';
import { AppError } from '@/lib/store';
import {
  deleteTeacherVoiceClip,
  readLocalTeacherVoiceClip,
  rehydrateTeacherVoiceFromR2IfMissing,
  saveTeacherVoiceClip,
  TEACHER_QUICK_VOICE_PROMPTS,
  trainAndSaveTeacherVoice,
} from '@/lib/teacher-voice-store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const url = new URL(req.url);
  const clipId = url.searchParams.get('clip');
  if (clipId) {
    try {
      await requireTeacher();
      const user = await currentUser();
      const ownerId = user?.id || 'teacher:default';
      const buf = await readLocalTeacherVoiceClip(ownerId, clipId);
      if (!buf) return new Response('Not found', { status: 404 });
      return new Response(new Uint8Array(buf), {
        headers: { 'Content-Type': 'audio/wav', 'Cache-Control': 'private, no-store' },
      });
    } catch {
      return new Response('Unauthorized', { status: 401 });
    }
  }

  return route(async () => {
    await requireTeacher();
    const user = await currentUser();
    const ownerId = user?.id || 'teacher:default';
    const fallbackName = user?.name ? `Giọng ${user.name}` : 'Giọng Giảng viên';
    return {
      profile: await rehydrateTeacherVoiceFromR2IfMissing(ownerId, fallbackName),
      prompts: TEACHER_QUICK_VOICE_PROMPTS,
    };
  });
}

export function POST(req: Request) {
  return route(async () => {
    await requireTeacher();
    const user = await currentUser();
    const ownerId = user?.id || 'teacher:default';
    const fallbackName = user?.name ? `Giọng ${user.name}` : 'Giọng Giảng viên';
    const ct = req.headers.get('content-type') || '';

    if (ct.includes('application/json')) {
      const b = (await req.json().catch(() => ({}))) as {
        action?: string;
        displayName?: string;
      };
      if (b.action === 'train') {
        const profile = await trainAndSaveTeacherVoice(ownerId, b.displayName || fallbackName);
        return { profile };
      }
      throw new AppError('Hành động không hợp lệ.', 400);
    }

    let form: FormData;
    try {
      form = await boundedForm(req, 15 * 1024 * 1024);
    } catch (e) {
      if (e instanceof IngestError) throw new AppError(e.message, e.status);
      throw e;
    }

    const audio = form.get('audio');
    if (!(audio instanceof File) || !audio.size) {
      throw new AppError('Chưa nhận được tệp âm thanh thu âm.', 400);
    }
    const promptId = String(form.get('promptId') || '').trim();
    const text = String(form.get('text') || '').trim();
    const displayName = String(form.get('displayName') || fallbackName).trim();
    const durationSec = Number(form.get('durationSec') || 4);
    const wavBuffer = Buffer.from(await audio.arrayBuffer());

    const profile = await saveTeacherVoiceClip({
      ownerUserId: ownerId,
      displayName,
      promptId,
      text,
      durationSec,
      wavBuffer,
    });
    return { profile };
  });
}

export function DELETE(req: Request) {
  return route(async () => {
    await requireTeacher();
    const user = await currentUser();
    const ownerId = user?.id || 'teacher:default';
    const url = new URL(req.url);
    const promptId = url.searchParams.get('promptId') || '';
    if (!promptId) throw new AppError('Thiếu mã câu thu âm cần xóa.', 400);
    const profile = await deleteTeacherVoiceClip(ownerId, promptId);
    return { profile };
  });
}
