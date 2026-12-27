import { guardAiCall } from '@/lib/ai-guard';
import { currentUser, requireLearner } from '@/lib/auth';
import { field, body, publicMessage, route, type Context } from '@/lib/http';
import { formatServerTimingHeader, recordLatencyEvent } from '@/lib/latency-telemetry';
import { AppError, getLesson, getSession } from '@/lib/store';
import { grantHelpAudio } from '@/lib/help-audio';
import { lessonHelpDetailed } from '@/lib/fein';
import { prewarmSpokenTextClauses } from '@/lib/fein-gpu-tts';
import { splitFastSpokenClauses } from '@/lib/fein-global-ticket';

export async function POST(req: Request, { params }: Context) {
  try {
    const [owner, user] = await Promise.all([requireLearner(), currentUser()]);
    const session = getSession((await params).id, owner, user?.id);
    const data = await body(req),
      lesson = getLesson(session.lessonId);
    if (typeof data.at !== 'number' || !Number.isFinite(data.at) || data.at < 0)
      throw new AppError('Mốc thời gian không hợp lệ.');
    const next = lesson.checkpoints.find((c) => !session.completed.includes(c.id));
    const cp = typeof data.checkpointId === 'string'
      ? lesson.checkpoints.find((c) => c.id === data.checkpointId && session.completed.includes(c.id))
      : undefined;
    const at = cp ? cp.at : Math.min(data.at, next?.at ?? lesson.duration, lesson.duration);
    const history = Array.isArray(data.history)
      ? data.history
          .slice(-8)
          .filter((x: unknown) => typeof x === 'string')
          .map((x: string) => x.slice(0, 900))
      : [];
    const question = field(data.question, 1000, 'câu hỏi');
    const wantStream = data.stream === true;
    await guardAiCall(req, 'chat');
    const t0 = Date.now();

    if (!wantStream) {
      let leadSent = false;
      const { reply, evidence, engine, sketch, prerequisite } = await lessonHelpDetailed(
        lesson,
        at,
        question,
        history,
        {
          onLeadSentence(lead) {
            if (leadSent) return;
            leadSent = true;
            prewarmSpokenTextClauses(lead);
          },
        },
      );
      prewarmSpokenTextClauses(reply);
      const totalMs = Date.now() - t0;
      recordLatencyEvent({ route: 'session-help', totalMs });
      return Response.json(
        {
          reply,
          evidence,
          engine,
          sketch,
          prerequisite,
          audioTicket: grantHelpAudio(session.id, reply),
        },
        {
          headers: {
            'Cache-Control': 'private, no-store',
            'Server-Timing': formatServerTimingHeader({ help_total: totalMs }),
          },
        },
      );
    }

    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        let closed = false;
        let leadSent = false;
        const sendLine = (obj: Record<string, unknown>) => {
          if (closed) return;
          try {
            controller.enqueue(encoder.encode(JSON.stringify(obj) + '\n'));
          } catch {
            closed = true;
          }
        };
        try {
          const { reply, evidence, engine, sketch, prerequisite } = await lessonHelpDetailed(
            lesson,
            at,
            question,
            history,
            {
              onLeadSentence(lead) {
                const clean = lead.trim();
                if (leadSent || !clean) return;
                leadSent = true;
                prewarmSpokenTextClauses(clean);
                sendLine({
                  type: 'lead',
                  lead: clean,
                  audioTicket: grantHelpAudio(session.id, clean),
                });
              },
            },
          );
          if (!leadSent) {
            const first = splitFastSpokenClauses(reply)[0];
            if (first) {
              leadSent = true;
              prewarmSpokenTextClauses(first);
              sendLine({ type: 'lead', lead: first, audioTicket: grantHelpAudio(session.id, first) });
            }
          }
          prewarmSpokenTextClauses(reply);
          recordLatencyEvent({ route: 'session-help-stream', totalMs: Date.now() - t0 });
          sendLine({
            type: 'done',
            reply,
            evidence,
            engine,
            sketch,
            prerequisite,
            audioTicket: grantHelpAudio(session.id, reply),
          });
        } catch (err) {
          sendLine({
            type: 'error',
            error: publicMessage(err, 'Chưa nhận được phản hồi. Hãy hỏi lại nhé.'),
          });
        } finally {
          if (!closed) {
            closed = true;
            controller.close();
          }
        }
      },
    });
    return new Response(stream, {
      headers: {
        'Content-Type': 'application/x-ndjson; charset=utf-8',
        'Cache-Control': 'private, no-store, no-transform',
        'X-Accel-Buffering': 'no',
      },
    });
  } catch (err) {
    return route(async () => {
      throw err;
    });
  }
}
