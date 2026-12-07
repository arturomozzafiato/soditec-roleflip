import { requireAdmin } from '@/lib/auth';
import { isCloudStorageConfigured } from '@/lib/cloud-storage';
import { restoreDatabaseFromR2IfNeeded } from '@/lib/db-cloud-sync';
import { body, route } from '@/lib/http';
import { AppError } from '@/lib/store';
import type { VoicePromptCategory, VoicePromptItem } from '@/lib/voice-dataset-prompts';
import {
  deleteCloudVoiceTake,
  getCloudVoiceTakeAudio,
  listCloudVoiceTakes,
  listCustomVoicePrompts,
  pushDatasetManifestToR2,
  saveCloudVoiceTake,
  saveCustomVoicePrompts,
} from '@/lib/voice-studio-store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const VALID_CATEGORIES: VoicePromptCategory[] = [
  'vi_lecture',
  'bilingual_stem',
  'en_academic',
  'fein_socratic',
  'special_notation',
];

export async function GET(req: Request) {
  const url = new URL(req.url);
  const promptId = url.searchParams.get('promptId');
  if (promptId) {
    try {
      await restoreDatabaseFromR2IfNeeded();
      await requireAdmin();
      const wav = await getCloudVoiceTakeAudio(promptId);
      if (!wav) {
        return Response.json({ error: 'Không tìm thấy bản thu âm trên đám mây.' }, { status: 404 });
      }
      return new Response(new Uint8Array(wav), {
        headers: {
          'Content-Type': 'audio/wav',
          'Cache-Control': 'private, no-store',
        },
      });
    } catch (err) {
      return Response.json(
        { error: err instanceof AppError ? err.message : 'Không thể tải bản thu.' },
        { status: err instanceof AppError ? err.status : 500 },
      );
    }
  }

  return route(async () => {
    await requireAdmin();
    return {
      cloudEnabled: isCloudStorageConfigured(),
      takes: listCloudVoiceTakes(),
      customPrompts: listCustomVoicePrompts(),
    };
  });
}

export function POST(req: Request) {
  return route(async () => {
    await requireAdmin();
    const contentType = req.headers.get('content-type') || '';

    if (contentType.includes('application/json')) {
      const data = await body(req);
      if (data.action === 'save_prompts' && Array.isArray(data.items)) {
        const rawItems = data.items as unknown[];
        const items: VoicePromptItem[] = rawItems
          .filter((x: unknown): x is Record<string, unknown> => Boolean(x && typeof x === 'object'))
          .map((x: Record<string, unknown>) => ({
            id: String(x.id || '').slice(0, 80),
            category: VALID_CATEGORIES.includes(x.category as VoicePromptCategory)
              ? (x.category as VoicePromptCategory)
              : 'bilingual_stem',
            text: String(x.text || '').replace(/\s+/g, ' ').trim().slice(0, 500),
            ...(typeof x.tip === 'string' && x.tip.trim() ? { tip: x.tip.trim().slice(0, 240) } : {}),
          }))
          .filter((x: VoicePromptItem) => Boolean(x.id && x.text.length >= 8));
        saveCustomVoicePrompts(items);
        return { ok: true, saved: items.length };
      }
      if (data.action === 'flush_manifest') {
        await pushDatasetManifestToR2();
        return { ok: true, cloudEnabled: isCloudStorageConfigured() };
      }
      throw new AppError('Hành động JSON không hợp lệ.', 400);
    }

    const form = await req.formData();
    const audioFile = form.get('audio');
    const rawMeta = form.get('meta');
    if (!(audioFile instanceof Blob) || typeof rawMeta !== 'string') {
      throw new AppError('Thiếu tệp âm thanh WAV hoặc thông tin mô tả câu thu.', 400);
    }

    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(rawMeta) as Record<string, unknown>;
    } catch {
      throw new AppError('Dữ liệu meta không đúng định dạng JSON.', 400);
    }

    const category = VALID_CATEGORIES.includes(parsed.category as VoicePromptCategory)
      ? (parsed.category as VoicePromptCategory)
      : 'bilingual_stem';
    const text = String(parsed.text || '').replace(/\s+/g, ' ').trim();
    if (!text) throw new AppError('Thiếu nội dung văn bản câu thu âm.', 400);

    const wavBytes = Buffer.from(await audioFile.arrayBuffer());
    if (wavBytes.byteLength > 25 * 1024 * 1024) {
      throw new AppError('Bản thu đơn lẻ vượt quá giới hạn 25 MB.', 413);
    }

    const take = await saveCloudVoiceTake({
      promptId: String(parsed.promptId || ''),
      category,
      text,
      durationSec: Number(parsed.durationSec) || 0,
      peakDb: Number(parsed.peakDb) || 0,
      rmsDb: Number(parsed.rmsDb) || 0,
      noiseFloorDb: typeof parsed.noiseFloorDb === 'number' ? parsed.noiseFloorDb : undefined,
      clipped: Boolean(parsed.clipped),
      sampleRate: Number(parsed.sampleRate) || 48000,
      deviceLabel: typeof parsed.deviceLabel === 'string' ? parsed.deviceLabel : undefined,
      wavBytes,
    });

    return {
      take,
      cloudEnabled: isCloudStorageConfigured(),
    };
  });
}

export function DELETE(req: Request) {
  return route(async () => {
    await requireAdmin();
    const url = new URL(req.url);
    const promptId = url.searchParams.get('promptId') || '';
    await deleteCloudVoiceTake(promptId);
    return { ok: true };
  });
}
