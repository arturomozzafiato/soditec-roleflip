import { randomUUID } from 'node:crypto';
import { requireAdmin } from '@/lib/auth';
import { body, route } from '@/lib/http';
import { AppError } from '@/lib/store';
import type { VoicePromptCategory, VoicePromptItem } from '@/lib/voice-dataset-prompts';
import { saveCustomVoicePrompts } from '@/lib/voice-studio-store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const VALID_CATEGORIES: VoicePromptCategory[] = [
  'special_notation',
  'bilingual_stem',
  'en_academic',
  'fein_socratic',
  'vi_lecture',
];

const SUB_ANGLES = [
  'khái niệm cốt lõi, trực giác hình học và ý nghĩa thực tiễn',
  'phân tích độ phức tạp, hiệu năng hệ thống và đánh đổi bộ nhớ - tốc độ',
  'các bẫy sai lầm phổ biến, điều kiện biên và trường hợp suy biến',
  'ứng dụng thực tế trong AI, Cloud, Data Engineering và tối ưu hóa',
  'so sánh ưu nhược điểm giữa hai phương pháp và câu hỏi gợi mở tư duy',
  'quy trình từng bước giải quyết bài toán và kiểm chứng kết quả',
];

function cleanSentence(raw: unknown): string {
  return String(raw || '')
    .normalize('NFC')
    .replace(/[’‘`]/g, "'")
    .replace(/[“”«»]/g, '"')
    .replace(/[–—]/g, '-')
    .replace(/…/g, '...')
    .replace(/[\\|{}<>^_=+~*#@$%&]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

async function generateSubBatch(
  key: string,
  category: VoicePromptCategory,
  domain: string,
  subAngle: string,
  batchSize: number,
): Promise<string[]> {
  const categoryGuide: Record<VoicePromptCategory, string> = {
    bilingual_stem:
      'Câu giảng bài Code-Switching Việt – Anh tự nhiên (16–30 chữ/câu): kết hợp mượt mà khung tiếng Việt với 2–5 thuật ngữ hoặc cụm từ tiếng Anh chuẩn (ví dụ: gradient descent, learning rate, hash table, latency, throughput, in practice, by definition, edge case, bottleneck...). TUYỆT ĐỐI giữ nguyên chính tả tiếng Anh, không phiên âm gạch nối.',
    en_academic:
      'Câu giảng bài đại học 100% bằng tiếng Anh học thuật chuẩn quốc tế (16–28 words/sentence), tự nhiên, rõ ràng, giàu ngữ điệu như giảng viên MIT/Stanford (xen kẽ cả câu giải thích và câu hỏi tương tác trên lớp).',
    fein_socratic:
      'Câu đối thoại Socratic ngắn gọn, giàu cảm xúc bằng tiếng Anh hoặc Code-Switching Việt – Anh (15–28 words), khen ngợi điểm đúng và đặt câu hỏi gợi mở sắc sảo.',
    vi_lecture:
      'Câu giảng bài đại học bằng tiếng Việt chuẩn (18–32 chữ/câu), văn phong tự nhiên, viết mọi con số thành chữ.',
    special_notation:
      'Câu giảng bài chuyên luyện đọc SỐ ĐẾM, MÃ HỌC PHẦN ĐẠI HỌC (như MI1144E đọc là "em ai một một bốn bốn i", MI1111 đọc là "em ai một một một một", IT3011 đọc là "ai ti ba không một một"), SỐ THẬP PHÂN, PHẦN TRĂM, LŨY THỪA, ĐƠN VỊ KỸ THUẬT & TỪ VIẾT TẮT CÔNG NGHỆ (18–28 chữ/câu). BẮT BUỘC viết hoàn toàn bằng chữ đọc ra miệng (ví dụ: "một nghìn", "một nghìn không trăm hai mươi tư", "em ai một một bốn bốn i", "chín mươi tám phẩy năm phần trăm", "gi pi iu", "ây pi ai"), TUYỆT ĐỐI KHÔNG để lại chữ số 0-9 hay mã viết liền trong câu.',
  };

  const instruction = `Bạn là chuyên gia thiết kế bộ ngữ liệu thu âm giọng nói (TTS Corpus Designer) cho mô hình F5-TTS song ngữ Anh – Việt.
Hãy sinh đúng ${batchSize} câu đọc thu âm hoàn toàn khác nhau, dễ đọc trôi chảy trong 1 hơi thở (6–10 giây/câu).
TUYỆT ĐỐI KHÔNG dùng ký hiệu toán học thô như \\in, \\cup, =, ->, ^, _, /, % (hãy viết thành chữ đọc tự nhiên như "equals", "two to the power of n", "O of n log n", "bằng", "phần trăm").
Chủ đề chuyên môn: ${domain}. Góc khai thác lô này: ${subAngle}.
Yêu cầu loại câu: ${categoryGuide[category]}`;

  const schema = {
    type: 'object',
    properties: {
      sentences: {
        type: 'array',
        items: { type: 'string' },
      },
    },
    required: ['sentences'],
  };

  const models = ['gemini-3-flash-preview', 'gemini-3.5-flash', 'gemini-3.5-flash-lite', 'gemini-2.0-flash'];
  for (const model of models) {
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: instruction }] },
            contents: [{ role: 'user', parts: [{ text: JSON.stringify({ category, domain, subAngle, count: batchSize }) }] }],
            generationConfig: {
              responseMimeType: 'application/json',
              responseJsonSchema: schema,
              temperature: 0.9,
            },
          }),
          signal: AbortSignal.timeout(55_000),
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
      const parsed = JSON.parse(raw) as { sentences?: unknown[] };
      if (Array.isArray(parsed.sentences)) {
        const cleaned = parsed.sentences
          .map(cleanSentence)
          .filter((s) => s.length >= 30 && s.length <= 320);
        if (cleaned.length > 0) return cleaned;
      }
    } catch {
      continue;
    }
  }
  return [];
}

export function POST(req: Request) {
  return route(async () => {
    await requireAdmin();
    const data = await body(req);
    const category = VALID_CATEGORIES.includes(data.category as VoicePromptCategory)
      ? (data.category as VoicePromptCategory)
      : 'bilingual_stem';
    const domain = String(
      data.domain || 'Computer Science, AI, Deep Learning, Linear Algebra, Distributed Systems & Cloud',
    ).slice(0, 300);
    const requestedCount = Math.min(300, Math.max(10, Number(data.count) || 100));

    const key = process.env.GEMINI_API_KEY?.trim();
    if (!key) {
      throw new AppError('Chưa cấu hình GEMINI_API_KEY để sinh thêm kịch bản thu âm tự động.', 503);
    }

    const chunkSize = 50;
    const numChunks = Math.ceil(requestedCount / chunkSize);
    const tasks = Array.from({ length: numChunks }, (_, i) => {
      const size = i === numChunks - 1 ? requestedCount - i * chunkSize : chunkSize;
      const subAngle = SUB_ANGLES[i % SUB_ANGLES.length];
      return generateSubBatch(key, category, domain, subAngle, Math.max(15, size));
    });

    const batchResults = await Promise.all(tasks);
    const seen = new Set<string>();
    const deduped: string[] = [];
    for (const arr of batchResults) {
      for (const s of arr) {
        const k = s.toLowerCase();
        if (!seen.has(k)) {
          seen.add(k);
          deduped.push(s);
        }
      }
    }

    if (!deduped.length) {
      throw new AppError('Chưa sinh được lô câu mới từ Gemini. Vui lòng thử lại sau giây lát.', 503);
    }

    const items: VoicePromptItem[] = deduped.slice(0, requestedCount).map((text) => ({
      id: `${category}-${randomUUID().slice(0, 8)}`,
      category,
      text,
    }));

    saveCustomVoicePrompts(items);
    return { items };
  });
}
