import { guardAiCall } from '@/lib/ai-guard';
import { currentUser, isTeacher } from '@/lib/auth';
import { FEIN_GREETING_IDLE } from '@/lib/fein-greeting';
import {
  consumePrewarmedClauseAudio,
  setPrewarmedClauseAudio,
  signGlobalFeinTicket,
  splitFastSpokenClauses,
} from '@/lib/fein-global-ticket';
import { OFF_TOPIC, OFF_TOPIC_SENTENCES, TOPIC_RULES, TOPIC_SCHEMA } from '@/lib/fein-scope';
import { DEFAULT_FEIN_VOICE_ID, type FeinVoiceId } from '@/lib/fein-voice-profiles';
import {
  FEIN_SITE_MAP_PROMPT,
  inferInstantWebActions,
  isWebCommand,
  sanitizeFeinActions,
  type FeinWebAction,
} from '@/lib/fein-web-agent';
import { body, route } from '@/lib/http';
import { listPublishedLMSCourses } from '@/lib/lms-store';
import { AppError } from '@/lib/store';
import { warmupCustomVoiceServer } from '@/lib/vbee';
import { feinGpuSpeech } from '@/lib/fein-gpu-tts';
import { recordLatencyEvent } from '@/lib/latency-telemetry';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface ChatHistoryTurn {
  role: 'user' | 'assistant';
  text: string;
}

function cleanSpokenSentence(raw: string, ensurePeriod = true): string {
  let clean = String(raw || '')
    .replace(/[*#`]+/g, '')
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
  if (!target || consumePrewarmedClauseAudio(target, voiceId)) return;
  const p = feinGpuSpeech(target, { nfeStep: 16, format: 'wav' }).catch(() => null);
  setPrewarmedClauseAudio(target, p, voiceId);
}

export function GET(req: Request) {
  return route(async () => {
    // Every page view calls this, so reuse the greeting audio and skip quietly once the quota is spent.
    if (!consumePrewarmedClauseAudio(FEIN_GREETING_IDLE, DEFAULT_FEIN_VOICE_ID)) {
      const allowed = await guardAiCall(req, 'tts').then(() => true, () => false);
      if (allowed) {
        void warmupCustomVoiceServer().catch(() => {});
        prewarmSentenceOnGpu(FEIN_GREETING_IDLE, DEFAULT_FEIN_VOICE_ID);
      }
    }
    return {
      ok: true,
      ready: true,
    };
  });
}

export async function POST(req: Request) {
  try {
    const data = await body(req);
    const message = String(data.message || '').replace(/\s+/g, ' ').trim();
    if (!message || message.length > 1200) {
      throw new AppError('Hãy nói hoặc nhập câu hỏi từ 1 đến 1.200 ký tự cho Fein.', 400);
    }
    await guardAiCall(req, 'chat');
    void warmupCustomVoiceServer().catch(() => {});

    const wantStream = data.stream === true;
    const voiceId = DEFAULT_FEIN_VOICE_ID;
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
      let actions: FeinWebAction[] = [];
      let leadDispatched = false;
      let offTopic = false;

      if (geminiKey) {
        const systemInstruction = `Bạn là Fein (chú sâu xanh) — Trợ lý AI Giọng nói Song ngữ (Việt – Anh) phản xạ tức thì của RoleFlip.
${TOPIC_RULES}
QUY TẮC TRẢ LỜI 2 TẦNG TỨC THÌ (lead + detail):
- "lead": BẮT BUỘC là 1 câu mở đầu ĐỘC LẬP, HOÀN CHỈNH, thật gọn (chỉ 5 đến 9 chữ, kết thúc bằng dấu chấm "." hoặc chấm than "!"), đi thẳng vào trọng tâm câu trả lời để GPU phát tiếng ngay lập tức (VD: "Phương trình này có một nghiệm duy nhất." hoặc "Mình giải thích cực dễ hiểu ngay nhé!").
- "detail": 1 câu giải thích trọn vẹn, mượt mà nối tiếp theo sau (10 đến 24 chữ, kết thúc bằng dấu chấm "."). Để chuỗi rỗng "" nếu câu "lead" đã trả lời đủ ý.
- Giữ nguyên thuật ngữ chuyên ngành tiếng Anh tự nhiên (Code-switching Việt – Anh), KHÔNG dùng markdown định dạng chữ (*, #), KHÔNG dùng dấu ngoặc đơn cho chú thích văn xuôi.
- QUY TẮC KÝ HIỆU TOÁN CHUẨN LATEX BẮT BUỘC: Mọi biến số, chỉ số, biểu thức, đạo hàm, tích phân và công thức toán (như $x_1, x_2$, $f(x_1) = f(x_2)$, $ax + b = 0$, $\\frac{du}{dx}$, $\\int u\\,dv$) BẮT BUỘC viết bằng LaTeX chuẩn trong cặp dấu \`$...$\` để hiển thị đẹp trên màn hình. TUYỆT ĐỐI KHÔNG tự phiên âm sang chữ tiếng Việt kiểu "ích một", "a ích cộng bê", "đê u" (hệ thống đọc giọng nói sẽ tự động chuyển LaTeX sang phát âm chuẩn!).
- Trang hiện tại: ${pathname} | Người dùng: ${teacher ? 'Giảng viên' : user ? user.name : 'Sinh viên'}
- Đường dẫn nội bộ hợp lệ cho suggestedLinks: "/", "/courses", "/my-reports", "/login", "/teacher", "/teacher/ai-course", "/teacher/voice-studio", "/teacher/instructor", "/teacher/studio" (để [] nếu không cần).
- Khoá học hiện có:
${courseCatalogSummary || '(Chưa có khoá học nào)'}
${FEIN_SITE_MAP_PROMPT}`;

        const schema = {
          type: 'object',
          properties: {
            topic: TOPIC_SCHEMA,
            lead: { type: 'string' },
            detail: { type: 'string' },
            actions: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  type: {
                    type: 'string',
                    enum: ['navigate', 'click', 'focus', 'scroll', 'back', 'scroll_top', 'scroll_bottom'],
                  },
                  href: { type: 'string' },
                  selector: { type: 'string' },
                  label: { type: 'string' },
                },
                required: ['type', 'label'],
              },
            },
            suggestedLinks: {
              type: 'array',
              items: {
                type: 'object',
                properties: { label: { type: 'string' }, href: { type: 'string' } },
                required: ['label', 'href'],
              },
            },
          },
          required: ['topic', 'lead', 'detail', 'actions', 'suggestedLinks'],
          propertyOrdering: ['topic', 'lead', 'detail', 'actions', 'suggestedLinks'],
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
            const tReqStart = Date.now();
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
                    temperature: 0.25,
                    maxOutputTokens: 700,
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

                // The first sentence goes to the GPU and the browser as soon as it is complete, once the topic allows it.
                const topic = rawJson.match(/^\s*\{\s*"topic"\s*:\s*"(\w+)"/)?.[1];
                if (topic === OFF_TOPIC) offTopic = true;
                if (!leadDispatched && topic && !offTopic) {
                  const leadMatch = rawJson.match(/^\s*\{\s*"topic"\s*:\s*"\w+"\s*,\s*"lead"\s*:\s*"((?:[^"\\]|\\.)*)"/);
                  if (leadMatch) {
                    const decodedLead = JSON.parse(`"${leadMatch[1]}"`) as string;
                    const cleanedLead = cleanSpokenSentence(decodedLead, true);
                    if (cleanedLead.length >= 3) {
                      leadDispatched = true;
                      leadOut = cleanedLead;
                      recordLatencyEvent({
                        route: 'fein-global-lead',
                        llmTtftMs: Date.now() - tReqStart,
                      });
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
              if (offTopic) {
                // Nothing after this point would be shown, so stop paying for it.
                await reader.cancel().catch(() => {});
                break;
              }
            }
            if (!offTopic && sseBuf.trim()) processSseLine(sseBuf);
            if (offTopic) break;

            const trimmedJson = rawJson.trim();
            if (!trimmedJson) continue;
            const parsed = JSON.parse(trimmedJson) as {
              topic?: string;
              lead?: string;
              detail?: string;
              reply?: string;
              actions?: unknown;
              suggestedLinks?: Array<{ label?: string; href?: string }>;
            };

            if (parsed.topic === OFF_TOPIC) {
              offTopic = true;
              break;
            }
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
                for (const dc of splitFastSpokenClauses(detailOut)) {
                  prewarmSentenceOnGpu(dc, voiceId);
                }
              }
              actions = sanitizeFeinActions(parsed.actions, validCourseHrefs);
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

      const command = isWebCommand(message);
      if (!command && actions.length) {
        // The reader asked about a page. Offer it instead of taking them away.
        const offered = actions.flatMap((a) => (a.type === 'navigate' ? [{ label: a.label, href: a.href }] : []));
        suggestedLinks = [...suggestedLinks, ...offered.filter((o) => !suggestedLinks.some((l) => l.href === o.href))].slice(0, 2);
        actions = [];
      } else if (command && !actions.length) {
        actions = inferInstantWebActions(message, teacher, pathname);
      }

      if (!leadOut) {
        if (actions.length) {
          leadOut = 'Fein làm ngay đây!';
        } else if (offTopic) {
          [leadOut, detailOut] = OFF_TOPIC_SENTENCES;
        } else {
          leadOut = 'Fein chưa trả lời được lúc này.';
          detailOut = 'Bạn thử hỏi lại sau ít giây, hoặc mở bài giảng để học tiếp nhé.';
          suggestedLinks = [{ label: 'Mở danh mục Khoá học', href: '/courses' }];
        }
        prewarmSentenceOnGpu(leadOut, voiceId);
        onLeadReady?.(leadOut);
        for (const dc of splitFastSpokenClauses(detailOut)) {
          prewarmSentenceOnGpu(dc, voiceId);
        }
      }

      const detailClauses = detailOut ? splitFastSpokenClauses(detailOut) : [];
      const clauses = [leadOut, ...detailClauses].filter(Boolean);
      const reply = clauses.join(' ');
      return {
        reply,
        clauses,
        voiceId,
        actions,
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
