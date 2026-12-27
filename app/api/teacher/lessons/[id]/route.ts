import { requireTeacher } from '@/lib/auth';
import { body, route, type Context } from '@/lib/http';
import { getLesson, saveLesson, saveTeacherEditedLesson } from '@/lib/store';
import { parseLesson, requireRecordedVoice } from '@/lib/validation';
import { vbeeSpeaking } from '@/lib/vbee';
import { prepareQuestionAudio } from '@/lib/vbee-preview';
export function GET(_: Request, { params }: Context) {
  return route(async () => {
    await requireTeacher();
    return { lesson: getLesson((await params).id) };
  });
}
export function PUT(req: Request, { params }: Context) {
  return route(async () => {
    await requireTeacher();
    const id = (await params).id;
    const raw = await body(req);
    const parsed = parseLesson(raw, id);
    const existing = getLesson(id);
    if (parsed.published && !existing.published) requireRecordedVoice(parsed);
    const lesson =
      raw.allowPublishedEdit === true && existing.published
        ? saveTeacherEditedLesson(parsed)
        : saveLesson(parsed, false);
    if (lesson.published && vbeeSpeaking()) {
      for (const cp of lesson.checkpoints) {
        if (cp.prompt.trim()) void prepareQuestionAudio(cp.prompt).catch(() => {});
      }
    }
    return { lesson };
  });
}
