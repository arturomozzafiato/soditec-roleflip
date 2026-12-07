import { getLesson } from '@/lib/store';
import type { Context } from '@/lib/http';
function time(n: number) {
  return new Date(Math.round(n * 1000)).toISOString().slice(11, 23);
}
export async function GET(_: Request, { params }: Context) {
  try {
    const l = getLesson((await params).id);
    if (!l.published) return new Response(null, { status: 404 });
    const data = l.segments.map(
      (s) =>
        time(s.start) + ' --> ' + time(s.end) + '\n' + s.text.replace(/[<>]/g, '').replace(/\s+/g, ' '),
    );
    return new Response('WEBVTT\n\n' + data.join('\n\n') + '\n', {
      headers: { 'Content-Type': 'text/vtt; charset=utf-8' },
    });
  } catch {
    return new Response(null, { status: 404 });
  }
}
