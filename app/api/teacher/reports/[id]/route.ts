import { requireTeacher } from '@/lib/auth';
import { body, route, type Context } from '@/lib/http';
import { getLesson, listFinished, savedOverview, generateOverview, saveOverview } from '@/lib/store';
import { sampleCohortFor } from '@/lib/reports';
import { analyzeClassReport } from '@/lib/fein';
import { demo } from '@/lib/demo';
import { latexDemo } from '@/lib/latex-demo';

const hasSample = (id: string) => id === demo.id || id === latexDemo.id;
function cohort(id: string, sample: boolean) {
  return sample && hasSample(id) ? sampleCohortFor(id) : listFinished(id);
}
export function GET(req: Request, { params }: Context) {
  return route(async () => {
    await requireTeacher();
    const { id } = await params;
    const lesson = getLesson(id);
    const sample = hasSample(id) && new URL(req.url).searchParams.get('sample') === '1';
    return { lesson, sessions: cohort(id, sample), overview: savedOverview(id, sample) };
  });
}
export function POST(req: Request, { params }: Context) {
  return route(async () => {
    await requireTeacher();
    const { id } = await params,
      b = await body(req);
    const sample = b.sample === true;
    const overview = generateOverview(id, sample);
    const lesson = getLesson(id);
    const aiInsight = await analyzeClassReport(lesson, overview);
    const enriched = { ...overview, aiInsight };
    saveOverview(id, sample, overview, enriched);
    return { overview: enriched };
  });
}
