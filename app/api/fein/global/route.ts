import { currentUser, isTeacher } from '@/lib/auth';
import {
  setPrewarmedClauseAudio,
  signGlobalFeinTicket,
  splitFastSpokenClauses,
} from '@/lib/fein-global-ticket';
import { normalizeFeinVoiceId, type FeinVoiceId } from '@/lib/fein-voice-profiles';
import { body, route } from '@/lib/http';
import { listPublishedLMSCourses } from '@/lib/lms-store';
import { AppError } from '@/lib/store';
import { vbeeAudio, warmupCustomVoiceServer } from '@/lib/vbee';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface ChatHistoryTurn {
  role: 'user' | 'assistant';
  text: string;
}

function cleanSpokenSentence(raw: string, ensurePeriod = true): string {
  let clean = String(raw || '')
    .replace(/[*#`\\]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return '';
  if (ensurePeriod && !/[.!?…]$/.test(clean)) {
    clean = clean.replace(/[,;:]+$/, '').trim() + '.';
  }
  return clean;
}

function prewarmSentenceOnGpu(sentence: string, voiceId: FeinVoiceId): void {
  const target = sentence.replace(/\s+/g, ' ').trim();
  if (!target) return;
  const p = vbeeAudio(target, AbortSignal.timeout(45_000), voiceId, {
    stream: false,
    skipAiPronunciation: true,
    nfeStep: 32,
  })
    .then(async (r) => (r.ok ? Buffer.from(await r.arrayBuffer()) : null))
    .catch(() => null);
  setPrewarmedClauseAudio(target, p, voiceId);
}

export function GET() {
  return route(async () => {
    void warmupCustomVoiceServer().catch(() => {});
    return {
      ok: true,
      ready: true,
    };
  });
}

export async function POST(req: Request) {
  try {
    void warmupCustomVoiceServer().catch(() => {});
    const data = await body(req);
    const message = String(data.message || '').replace(/\s+/g, ' ').trim();
    if (!message || message.length > 1200) {
      throw new AppError('Hãy nói hoặc nhập câu hỏi từ 1 đến 1.200 ký tự cho Fein.', 400);
    }

    const wantStream = data.stream === true;
    const voiceId = normalizeFeinVoiceId(data.voice);
    const pathname = String(data.pathname || '/').slice(0, 160);
    const rawHistory = Array.isArray(data.history) ? (data.history as unknown[]) : [];
    const history: ChatHistoryTurn[] = rawHistory
      .slice(-4)
      .filter((h: unknown): h is Record<string, unknown> => Boolean(h && typeof h === 'object'))
      .map((h: Record<string, unknown>): ChatHistoryTurn => ({
        role: h.role === 'assistant' ? 'assistant' : 'user',
        text: String(h.text || '').replace(/\s+/g, ' ').trim().slice(0, 320),
      }))
      .filter((h) => h.text.length > 0);

    const [user, teacher] = await Promise.all([currentUser(), isTeacher()]);
    const courses = listPublishedLMSCourses();
    const courseCatalogSummary = courses
      .slice(0, 6)
      .map((c) => `- "${c.title}" (/courses/${encodeURIComponent(c.id)})`)
      .join('\n');

    const validStaticHrefs = new Set([
      '/',
      '/courses',
      '/my-reports',
      '/login',
      '/teacher',
      '/teacher/ai-course',
      '/teacher/voice-studio',
      '/teacher/studio',
      '/teacher/libraries',
      '/teacher/instructor',
    ]);
    const validCourseHrefs = new Set(courses.map((c) => `/courses/${encodeURIComponent(c.id)}`));

    const geminiKey = process.env.GEMINI_API_KEY?.trim();

    const generateStreamingTurn = async (onLeadReady?: (lead: string) => void) => {
      let leadOut = '';
      let detailOut = '';
      let suggestedLinks: Array<{ label: string; href: string }> = [];
      let leadDispatched = false;

      if (geminiKey) {
        const systemInstruction = `Bạn là Fein (chú sâu xanh SoDiTEC) — Trợ lý AI Giọng nói Song ngữ (Việt – Anh) phản xạ tức thì của SoDiTEC × RoleFlip.
QUY TẮC TRẢ LỜI 2 TẦNG TỨC THÌ (lead + detail):
- "lead": BẮT BUỘC là 1 câu mở đầu ĐỘC LẬP, HOÀN CHỈNH, thật gọn (chỉ 5 đến 9 chữ, kết thúc bằng dấu chấm "." hoặc chấm than "!"), đi thẳng vào trọng tâm câu trả lời để GPU phát tiếng ngay lập tức (VD: "Phương trình này có một nghiệm duy nhất." hoặc "Mình giải thích cực dễ hiểu ngay nhé!").
- "detail": 1 câu giải thích trọn vẹn, mượt mà nối tiếp theo sau (10 đến 24 chữ, kết thúc bằng dấu chấm "."). Để chuỗi rỗng "" nếu câu "lead" đã trả lời đủ ý.
- Giữ nguyên thuật ngữ chuyên ngành tiếng Anh tự nhiên (Code-switching Việt – Anh), KHÔNG dùng ký tự markdown (*, #, \\), KHÔNG dùng dấu ngoặc đơn.
- QUY TẮC PHIÊN ÂM TOÁN & CHỈ SỐ BẮT BUỘC: Mọi biến số có chỉ số như x1, x2, X1, X2, x₁, x₂, v1, v2, a1, a2 và công thức toán (như f(x1) = f(x2), ax + b) BẮT BUỘC viết thẳng thành chữ tiếng Việt tự nhiên: "ích một", "ích hai", "ép ích một bằng ép ích hai", "a ích cộng bê" — TUYỆT ĐỐI KHÔNG viết thô "x1", "x2", "X1", "X2"!
- Trang hiện tại: ${pathname} | Người dùng: ${teacher ? 'Giảng viên' : user ? user.name : 'Sinh viên'}
- Đường dẫn nội bộ hợp lệ cho suggestedLinks: "/", "/courses", "/my-reports", "/login", "/teacher", "/teacher/ai-course", "/teacher/voice-studio" (để [] nếu không cần chuyển trang).
- Khoá học hiện có:
${courseCatalogSummary}`;

        const schema = {
          type: 'object',
          properties: {
            lead: { type: 'string' },
            detail: { type: 'string' },
            suggestedLinks: {
              type: 'array',
              items: {
                type: 'object',
                properties: { label: { type: 'string' }, href: { type: 'string' } },
                required: ['label', 'href'],
              },
            },
          },
          required: ['lead', 'detail', 'suggestedLinks'],
          propertyOrdering: ['lead', 'detail', 'suggestedLinks'],
        };

        const contents = [
          ...history.map((h) => ({
            role: h.role === 'assistant' ? 'model' : 'user',
            parts: [{ text: h.text }],
          })),
          { role: 'user', parts: [{ text: message }] },
        ];

        for (const model of ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-3.6-flash']) {
          try {
            const thinkingLevel = model.includes('lite') ? 'MINIMAL' : 'LOW';
            const res = await fetch(
              `https://generativelanguage.googleapis.com/v1beta/models/${model}:streamGenerateContent?alt=sse`,
              {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'x-goog-api-key': geminiKey },
                body: JSON.stringify({
                  systemInstruction: { parts: [{ text: systemInstruction }] },
                  contents,
                  generationConfig: {
                    responseMimeType: 'application/json',
                    responseJsonSchema: schema,
                    temperature: 0.3,
                    maxOutputTokens: 160,
                    thinkingConfig: { thinkingLevel },
                  },
                }),
                signal: AbortSignal.timeout(7_000),
              },
            );
            if (!res.ok || !res.body) continue;

            const reader = res.body.getReader();
            const decoder = new TextDecoder();
            let sseBuf = '';
            let rawJson = '';

            const processSseLine = (line: string) => {
              const trimmed = line.trim();
              if (!trimmed.startsWith('data:')) return;
              const payload = trimmed.slice(5).trim();
              if (!payload || payload === '[DONE]') return;
              try {
                const evt = JSON.parse(payload) as {
                  candidates?: Array<{ content?: { parts?: Array<{ thought?: boolean; text?: string }> } }>;
                };
                const chunkText =
                  evt.candidates?.[0]?.content?.parts
                    ?.filter((p) => !p.thought)
                    .map((p) => p.text || '')
                    .join('') || '';
                if (!chunkText) return;
                rawJson += chunkText;

                // As soon as `"lead": "..."` closes (~350-450ms!), immediately send Sentence 1 to GPU + browser!
                if (!leadDispatched) {
                  const leadMatch = rawJson.match(/\{\s*"lead"\s*:\s*"((?:[^"\\]|\\.)*)"/);
                  if (leadMatch) {
                    const decodedLead = JSON.parse(`"${leadMatch[1]}"`) as string;
                    const cleanedLead = cleanSpokenSentence(decodedLead, true);
                    if (cleanedLead.length >= 3) {
                      leadDispatched = true;
                      leadOut = cleanedLead;
                      prewarmSentenceOnGpu(leadOut, voiceId);
                      onLeadReady?.(leadOut);
                    }
                  }
                }
              } catch {
                // ignore partial SSE event
              }
            };

            while (true) {
              const { value, done } = await reader.read();
              if (done) break;
              sseBuf += decoder.decode(value, { stream: true });
              let nl = sseBuf.indexOf('\n');
              while (nl >= 0) {
                const line = sseBuf.slice(0, nl);
                sseBuf = sseBuf.slice(nl + 1);
                processSseLine(line);
                nl = sseBuf.indexOf('\n');
              }
            }
            if (sseBuf.trim()) processSseLine(sseBuf);

            const trimmedJson = rawJson.trim();
            if (!trimmedJson) continue;
            const parsed = JSON.parse(trimmedJson) as {
              lead?: string;
              detail?: string;
              reply?: string;
              suggestedLinks?: Array<{ label?: string; href?: string }>;
            };

            if (!leadOut && parsed.lead) {
              leadOut = cleanSpokenSentence(parsed.lead, true);
              if (leadOut) {
                leadDispatched = true;
                prewarmSentenceOnGpu(leadOut, voiceId);
                onLeadReady?.(leadOut);
              }
            }
            if (parsed.detail) {
              detailOut = cleanSpokenSentence(parsed.detail, true);
            } else if (!leadOut && parsed.reply) {
              const split = splitFastSpokenClauses(cleanSpokenSentence(parsed.reply, true));
              leadOut = split[0] || '';
              detailOut = split.slice(1).join(' ');
              if (leadOut && !leadDispatched) {
                leadDispatched = true;
                prewarmSentenceOnGpu(leadOut, voiceId);
                onLeadReady?.(leadOut);
              }
            }

            if (leadOut) {
              if (detailOut) {
                prewarmSentenceOnGpu(detailOut, voiceId);
              }
              suggestedLinks = (parsed.suggestedLinks || [])
                .filter(
                  (l) =>
                    l.label &&
                    l.href &&
                    (validStaticHrefs.has(l.href) || validCourseHrefs.has(l.href)),
                )
                .slice(0, 2)
                .map((l) => ({ label: String(l.label).slice(0, 44), href: String(l.href) }));
              break;
            }
          } catch {
            if (leadDispatched) break;
            continue;
          }
        }
      }

      if (!leadOut) {
        leadOut = 'Fein nghe rõ rồi!';
        detailOut = 'Bạn hãy mở bài giảng tương tác hoặc nói rõ hơn chủ đề muốn mình giải thích nhé.';
        suggestedLinks = [{ label: 'Mở danh mục Khoá học', href: '/courses' }];
        prewarmSentenceOnGpu(leadOut, voiceId);
        onLeadReady?.(leadOut);
        prewarmSentenceOnGpu(detailOut, voiceId);
      }

      const detailClauses = detailOut ? splitFastSpokenClauses(detailOut) : [];
      const clauses = [leadOut, ...detailClauses].filter(Boolean);
      const reply = clauses.join(' ');
      return {
        reply,
        clauses,
        voiceId,
        suggestedLinks,
        ttsTicket: signGlobalFeinTicket(reply),
      };
    };

    if (!wantStream) {
      const result = await generateStreamingTurn();
      return Response.json(result, {
        headers: { 'Cache-Control': 'private, no-store' },
      });
    }

    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        let closed = false;
        const sendLine = (obj: Record<string, unknown>) => {
          if (closed) return;
          try {
            controller.enqueue(encoder.encode(JSON.stringify(obj) + '\n'));
          } catch {
            closed = true;
          }
        };
        try {
          const finalPayload = await generateStreamingTurn((lead) => {
            sendLine({
              type: 'lead',
              lead,
              leadTicket: signGlobalFeinTicket(lead),
              voiceId,
            });
          });
          sendLine({
            type: 'done',
            ...finalPayload,
          });
        } catch (err) {
          sendLine({
            type: 'error',
            error: err instanceof AppError ? err.message : 'Fein đang bận một chút, bạn thử lại nhé.',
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
    return Response.json(
      { error: err instanceof AppError ? err.message : 'Kết nối tạm gián đoạn, bạn thử lại nhé.' },
      { status: err instanceof AppError ? err.status : 500 },
    );
  }
}
