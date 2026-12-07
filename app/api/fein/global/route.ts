import { currentUser, isTeacher } from '@/lib/auth';
import {
  setPrewarmedClauseAudio,
  signGlobalFeinTicket,
  splitFastSpokenClauses,
} from '@/lib/fein-global-ticket';
import { normalizeFeinVoiceId } from '@/lib/fein-voice-profiles';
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

export function GET() {
  return route(async () => {
    void warmupCustomVoiceServer().catch(() => {});
    return {
      ok: true,
      ready: true,
    };
  });
}

export function POST(req: Request) {
  return route(async () => {
    void warmupCustomVoiceServer().catch(() => {});
    const data = await body(req);
    const message = String(data.message || '').replace(/\s+/g, ' ').trim();
    if (!message || message.length > 1200) {
      throw new AppError('Hãy nói hoặc nhập câu hỏi từ 1 đến 1.200 ký tự cho Fein.', 400);
    }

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

    let reply = '';
    let suggestedLinks: Array<{ label: string; href: string }> = [];

    const geminiKey = process.env.GEMINI_API_KEY?.trim();
    if (geminiKey) {
      const systemInstruction = `Bạn là Fein (chú sâu xanh SoDiTEC) — Trợ lý AI Giọng nói Song ngữ (Việt – Anh) phản xạ tức thì của SoDiTEC × RoleFlip.
QUY TẮC PHẢN XẠ GIỌNG NÓI TỨC THÌ & MƯỢT MÀ:
- Trả lời CỰC KỲ SÚC TÍCH, CHÍNH XÁC VÀ TỰ NHIÊN NHƯ ĐỐI THOẠI TRỰC TIẾP (tổng cộng 1 đến 2 câu trọn vẹn, khoảng 16–38 chữ).
- BẮT BUỘC mở đầu bằng 1 câu hoàn chỉnh thật gọn (6–10 chữ, kết thúc bằng dấu chấm "." hoặc dấu chấm than "!") để GPU phát âm thanh tức thì mượt mà tròn câu, sau đó viết tiếp tối đa 1 câu giải thích chính xác (10–24 chữ).
- Giữ nguyên thuật ngữ chuyên ngành tiếng Anh tự nhiên (Code-switching Việt – Anh), KHÔNG dùng ký tự markdown (*, #, \\), KHÔNG dùng dấu ngoặc đơn.
- QUY TẮC PHIÊN ÂM TOÁN & CHỈ SỐ BẮT BUỘC: Mọi biến số có chỉ số như x1, x2, X1, X2, x₁, x₂, v1, v2, a1, a2 và công thức toán (như f(x1) = f(x2), ax + b) BẮT BUỘC viết thẳng thành chữ tiếng Việt tự nhiên: "ích một", "ích hai", "ép ích một bằng ép ích hai", "a ích cộng bê" — TUYỆT ĐỐI KHÔNG viết thô "x1", "x2", "X1", "X2"!
- Trang hiện tại: ${pathname} | Người dùng: ${teacher ? 'Giảng viên' : user ? user.name : 'Sinh viên'}
- Đường dẫn nội bộ hợp lệ cho suggestedLinks: "/", "/courses", "/my-reports", "/login", "/teacher", "/teacher/ai-course", "/teacher/voice-studio" (để [] nếu không cần chuyển trang).
- Khoá học hiện có:
${courseCatalogSummary}`;

      const schema = {
        type: 'object',
        properties: {
          reply: { type: 'string' },
          suggestedLinks: {
            type: 'array',
            items: {
              type: 'object',
              properties: { label: { type: 'string' }, href: { type: 'string' } },
              required: ['label', 'href'],
            },
          },
        },
        required: ['reply', 'suggestedLinks'],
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
            `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', 'x-goog-api-key': geminiKey },
              body: JSON.stringify({
                systemInstruction: { parts: [{ text: systemInstruction }] },
                contents,
                generationConfig: {
                  responseMimeType: 'application/json',
                  responseJsonSchema: schema,
                  temperature: 0.32,
                  maxOutputTokens: 150,
                  thinkingConfig: { thinkingLevel },
                },
              }),
              signal: AbortSignal.timeout(6_500),
            },
          );
          if (!res.ok) continue;
          const json = (await res.json()) as {
            candidates?: Array<{ content?: { parts?: Array<{ thought?: boolean; text?: string }> } }>;
          };
          const raw = json.candidates?.[0]?.content?.parts
            ?.filter((p) => !p.thought)
            .map((p) => p.text || '')
            .join('')
            .trim();
          if (!raw) continue;
          const parsed = JSON.parse(raw) as {
            reply?: string;
            suggestedLinks?: Array<{ label?: string; href?: string }>;
          };
          if (parsed.reply && parsed.reply.trim().length > 3) {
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
            reply = parsed.reply.replace(/[*#`\\]+/g, '').replace(/\s+/g, ' ').trim();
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
          continue;
        }
      }
    }

    if (!reply) {
      reply =
        'Fein nghe rõ rồi! Bạn hãy mở bài giảng tương tác hoặc nói rõ hơn chủ đề muốn mình giải thích ngay nhé.';
      suggestedLinks = [{ label: 'Mở danh mục Khoá học', href: '/courses' }];
    }

    const clauses = splitFastSpokenClauses(reply);
    // Zero-RTT Head-Start: Immediately synthesize complete Sentence 1 on L4 GPU (`nfe_step=22` BF16 Sway Sampling)
    // BEFORE the HTTP JSON even lands in the browser!
    if (clauses[0]) {
      const firstClause = clauses[0];
      const p = vbeeAudio(firstClause, AbortSignal.timeout(45_000), voiceId, {
        stream: false,
        skipAiPronunciation: true,
        nfeStep: 22,
      })
        .then(async (r) => (r.ok ? Buffer.from(await r.arrayBuffer()) : null))
        .catch(() => null);
      setPrewarmedClauseAudio(firstClause, p, voiceId);
    }

    return {
      reply,
      clauses,
      voiceId,
      suggestedLinks,
      ttsTicket: signGlobalFeinTicket(reply),
    };
  });
}
