import { route } from '@/lib/http';
import { getLessonKnowledgeGraph } from '@/lib/knowledge-graph';

export const dynamic = 'force-dynamic';

export function GET(req: Request) {
  return route(async () => {
    const url = new URL(req.url);
    const lessonId = url.searchParams.get('lessonId')?.trim() || '';
    if (!lessonId) return { prerequisites: [], unlocks: [] };
    return getLessonKnowledgeGraph(lessonId);
  });
}
