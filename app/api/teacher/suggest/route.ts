import { requireTeacher } from '@/lib/auth';
import { body, route } from '@/lib/http';
import { suggestCheckpoints } from '@/lib/fein';
import { transcript } from '@/lib/validation';
import { AppError } from '@/lib/store';
import { vbeeSpeaking } from '@/lib/vbee';
import { prepareQuestionAudio } from '@/lib/vbee-preview';
export function POST(req: Request) {
  return route(async () => {
    await requireTeacher();
    const b = await body(req);
    if (
      typeof b.duration !== 'number' ||
      b.duration < 1 ||
      b.duration > 28800 ||
      !Number.isFinite(b.duration)
    )
      throw new AppError('Kiểm tra lại thời lượng video.');
    const checkpoints = await suggestCheckpoints(transcript(b.segments, b.duration), b.duration);
    if (vbeeSpeaking()) {
      for (const cp of checkpoints) {
        if (cp.prompt.trim()) void prepareQuestionAudio(cp.prompt).catch(() => {});
      }
    }
    return { checkpoints };
  });
}
