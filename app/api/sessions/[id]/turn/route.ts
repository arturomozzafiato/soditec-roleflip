import { guardAiCall } from '@/lib/ai-guard';
import { currentUser, requireLearner } from '@/lib/auth';
import { flushDatabaseCloudSyncNow } from '@/lib/db-cloud-sync';
import { grantHelpAudio } from '@/lib/help-audio';
import { body, field, publicMessage, route, type Context } from '@/lib/http';
import { formatServerTimingHeader, recordLatencyEvent } from '@/lib/latency-telemetry';
import { getSession, getLesson, isReplay, recordTurn, requireNext } from '@/lib/store';
import { AiQuotaUsedUp } from '@/lib/ai-quota';
import { evaluateTurn, turnAiNeed } from '@/lib/fein';
import { prewarmSpokenTextClauses } from '@/lib/fein-gpu-tts';
import { splitFastSpokenClauses } from '@/lib/fein-global-ticket';

export async function POST(req: Request, { params }: Context) {
  let b: Record<string, unknown> = {};
  try {
    const [owner, user] = await Promise.all([requireLearner(), currentUser()]);
    const id = (await params).id;
    b = await body(req);
    const wantStream = b.stream === true;
    const session = getSession(id, owner, user?.id),
      lesson = getLesson(session.lessonId);
    const key = field(b.requestId, 100, 'mã lượt trả lời'),
      checkpointId = field(b.checkpointId, 90, 'điểm dừng'),
      answer = field(b.answer, 3500, 'câu trả lời (tối đa 3.500 ký tự)');
    if (isReplay(id, key, checkpointId, answer)) {
      return Response.json({ session }, { headers: { 'Cache-Control': 'private, no-store' } });
    }
    const cp = requireNext(session, lesson, checkpointId);
    // A used-up AI quota must not stop the lesson: a multiple-choice answer is checked against the key, and an
    // explanation is kept for the lecturer.
    const need = turnAiNeed(cp);
    let useAi = need !== 'none';
    if (useAi) {
      try {
        await guardAiCall(req, 'chat');
      } catch (error) {
        if (need === 'required' && !(error instanceof AiQuotaUsedUp)) throw error;
        useAi = false;
      }
    }
    const t0 = Date.now();

    if (!wantStream) {
      let leadSent = false;
      const evaluation = await evaluateTurn(
        lesson,
        cp,
        answer,
        session.turns.filter((t) => t.checkpointId === checkpointId),
        {
          useAi,
          onLeadSentence(lead) {
            if (leadSent) return;
            leadSent = true;
            prewarmSpokenTextClauses(lead);
          },
        },
      );
      prewarmSpokenTextClauses(evaluation.feedback);
      const updated = recordTurn(
        owner,
        id,
        key,
        { checkpointId, answer, evaluation },
        session.turns.length,
        user?.id,
      );
      // Fire-and-forget R2 snapshot sync so student never waits 150–400ms after turn evaluation
      void flushDatabaseCloudSyncNow().catch(() => {});
      const totalMs = Date.now() - t0;
      recordLatencyEvent({ route: 'session-turn', totalMs });
      return Response.json(
        { session: updated },
        {
          headers: {
            'Cache-Control': 'private, no-store',
            'Server-Timing': formatServerTimingHeader({ turn_total: totalMs }),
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
          const evaluation = await evaluateTurn(
            lesson,
            cp,
            answer,
            session.turns.filter((t) => t.checkpointId === checkpointId),
            {
              useAi,
              onLeadSentence(lead) {
                const clean = lead.trim();
                if (leadSent || !clean) return;
                leadSent = true;
                prewarmSpokenTextClauses(clean);
                sendLine({
                  type: 'lead',
                  lead: clean,
                  audioTicket: grantHelpAudio(id, clean),
                });
              },
            },
          );
          if (!leadSent) {
            const first = splitFastSpokenClauses(evaluation.feedback)[0];
            if (first) {
              leadSent = true;
              prewarmSpokenTextClauses(first);
              sendLine({ type: 'lead', lead: first, audioTicket: grantHelpAudio(id, first) });
            }
          }
          prewarmSpokenTextClauses(evaluation.feedback);
          const updated = recordTurn(
            owner,
            id,
            key,
            { checkpointId, answer, evaluation },
            session.turns.length,
            user?.id,
          );
          void flushDatabaseCloudSyncNow().catch(() => {});
          const totalMs = Date.now() - t0;
          recordLatencyEvent({ route: 'session-turn-stream', totalMs });
          sendLine({ type: 'done', session: updated });
        } catch (err) {
          sendLine({
            type: 'error',
            error: publicMessage(err, 'Chưa gửi được câu trả lời. Hãy thử lại.'),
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
