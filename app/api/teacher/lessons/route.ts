import { requireTeacher } from '@/lib/auth';
import { body, route } from '@/lib/http';
import { listLessons, saveLesson } from '@/lib/store';
import { parseLesson, requireRecordedVoice } from '@/lib/validation';
import { vbeeSpeaking } from '@/lib/vbee';
import { prepareQuestionAudio } from '@/lib/vbee-preview';
export function GET() {
  return route(async () => {
    await requireTeacher();
    return { lessons: listLessons() };
  });
}
export function POST(req: Request) {
  return route(async () => {
    await requireTeacher();
    const parsed = parseLesson(await body(req));
    if (parsed.published) requireRecordedVoice(parsed);
    const lesson = saveLesson(parsed, true);
    if (lesson.published && vbeeSpeaking()) {
      for (const cp of lesson.checkpoints) {
        if (cp.prompt.trim()) void prepareQuestionAudio(cp.prompt).catch(() => {});
      }
    }
    return { lesson };
  });
}
