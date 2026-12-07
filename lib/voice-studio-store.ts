import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { getR2Config, r2GetObjectBuffer, r2PresignedGetUrl, r2PutObject } from './cloud-storage';
import { scheduleDatabaseCloudSync } from './db-cloud-sync';
import { AppError, db, getDataDirectory } from './store';
import type { VoicePromptCategory, VoicePromptItem } from './voice-dataset-prompts';

export interface CloudVoiceTakeMeta {
  promptId: string;
  category: VoicePromptCategory;
  text: string;
  durationSec: number;
  peakDb: number;
  rmsDb: number;
  noiseFloorDb?: number;
  clipped: boolean;
  sampleRate: number;
  deviceLabel?: string;
  r2Key: string;
  audioUrl: string;
  byteLength: number;
  createdAt: string;
}

let voiceTablesReady = false;
let manifestSyncTimer: ReturnType<typeof setTimeout> | null = null;

function ensureVoiceTables() {
  const d = db();
  if (voiceTablesReady) return d;
  d.exec(`
    CREATE TABLE IF NOT EXISTS voice_dataset_takes (
      prompt_id TEXT PRIMARY KEY,
      category TEXT NOT NULL,
      data TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS voice_dataset_prompts (
      id TEXT PRIMARY KEY,
      category TEXT NOT NULL,
      text TEXT NOT NULL,
      tip TEXT,
      created_at TEXT NOT NULL
    );
  `);
  voiceTablesReady = true;
  return d;
}

function localDatasetWavsDir(): string {
  return path.join(getDataDirectory(), 'voice-dataset', 'wavs');
}

export function sanitizePromptId(raw: string): string {
  const clean = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .slice(0, 80);
  if (!clean) throw new AppError('Mã câu thu âm (promptId) không hợp lệ.', 400);
  return clean;
}

export function listCloudVoiceTakes(): CloudVoiceTakeMeta[] {
  const rows = ensureVoiceTables()
    .prepare('SELECT data FROM voice_dataset_takes ORDER BY prompt_id ASC')
    .all() as Array<{ data: string }>;
  const out: CloudVoiceTakeMeta[] = [];
  for (const row of rows) {
    try {
      const parsed = JSON.parse(String(row.data)) as CloudVoiceTakeMeta;
      const freshUrl = getR2Config()
        ? r2PresignedGetUrl(parsed.r2Key, 7200) || parsed.audioUrl
        : `/api/teacher/voice-studio/takes?promptId=${encodeURIComponent(parsed.promptId)}`;
      out.push({ ...parsed, audioUrl: freshUrl });
    } catch {
      // skip malformed row
    }
  }
  return out;
}

export function listCustomVoicePrompts(): VoicePromptItem[] {
  const rows = ensureVoiceTables()
    .prepare('SELECT id, category, text, tip FROM voice_dataset_prompts ORDER BY created_at ASC')
    .all() as Array<{ id: string; category: VoicePromptCategory; text: string; tip: string | null }>;
  return rows.map((r) => ({
    id: r.id,
    category: r.category,
    text: r.text,
    ...(r.tip ? { tip: r.tip } : {}),
  }));
}

export function saveCustomVoicePrompts(items: VoicePromptItem[]): void {
  if (!items.length) return;
  const d = ensureVoiceTables();
  const stmt = d.prepare(
    `INSERT INTO voice_dataset_prompts (id, category, text, tip, created_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       category = excluded.category,
       text = excluded.text,
       tip = excluded.tip`,
  );
  const now = new Date().toISOString();
  for (const item of items) {
    const id = sanitizePromptId(item.id);
    stmt.run(id, item.category, item.text, item.tip ?? null, now);
  }
  scheduleDatabaseCloudSync();
}

export async function saveCloudVoiceTake(input: {
  promptId: string;
  category: VoicePromptCategory;
  text: string;
  durationSec: number;
  peakDb: number;
  rmsDb: number;
  noiseFloorDb?: number;
  clipped: boolean;
  sampleRate: number;
  deviceLabel?: string;
  wavBytes: Buffer;
}): Promise<CloudVoiceTakeMeta> {
  const promptId = sanitizePromptId(input.promptId);
  if (
    input.wavBytes.byteLength < 44 ||
    input.wavBytes.subarray(0, 4).toString('ascii') !== 'RIFF' ||
    input.wavBytes.subarray(8, 12).toString('ascii') !== 'WAVE'
  ) {
    throw new AppError('Dữ liệu âm thanh tải lên không đúng định dạng RIFF WAVE PCM.', 400);
  }

  const r2Key = `voice-dataset/wavs/${promptId}.wav`;
  await mkdir(localDatasetWavsDir(), { recursive: true });
  await writeFile(path.join(localDatasetWavsDir(), `${promptId}.wav`), input.wavBytes);

  let audioUrl = `/api/teacher/voice-studio/takes?promptId=${encodeURIComponent(promptId)}`;
  if (getR2Config()) {
    audioUrl = await r2PutObject(r2Key, input.wavBytes, 'audio/wav', 'no-cache');
  }

  const meta: CloudVoiceTakeMeta = {
    promptId,
    category: input.category,
    text: input.text.replace(/\s+/g, ' ').trim(),
    durationSec: Number(input.durationSec) || 0,
    peakDb: Number(input.peakDb) || 0,
    rmsDb: Number(input.rmsDb) || 0,
    ...(typeof input.noiseFloorDb === 'number' && Number.isFinite(input.noiseFloorDb)
      ? { noiseFloorDb: Number(input.noiseFloorDb) }
      : {}),
    clipped: Boolean(input.clipped),
    sampleRate: Number(input.sampleRate) || 48000,
    ...(input.deviceLabel ? { deviceLabel: String(input.deviceLabel).slice(0, 160) } : {}),
    r2Key,
    audioUrl,
    byteLength: input.wavBytes.byteLength,
    createdAt: new Date().toISOString(),
  };

  ensureVoiceTables()
    .prepare(
      `INSERT INTO voice_dataset_takes (prompt_id, category, data, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(prompt_id) DO UPDATE SET
         category = excluded.category,
         data = excluded.data,
         updated_at = excluded.updated_at`,
    )
    .run(promptId, meta.category, JSON.stringify(meta), meta.createdAt);

  scheduleDatabaseCloudSync();
  scheduleCloudDatasetManifestUpload();
  return meta;
}

export async function getCloudVoiceTakeAudio(promptIdRaw: string): Promise<Buffer | null> {
  const promptId = sanitizePromptId(promptIdRaw);
  const localPath = path.join(localDatasetWavsDir(), `${promptId}.wav`);
  if (existsSync(localPath)) {
    try {
      return await readFile(localPath);
    } catch {
      // fallback to R2
    }
  }
  if (getR2Config()) {
    return await r2GetObjectBuffer(`voice-dataset/wavs/${promptId}.wav`);
  }
  return null;
}

export async function deleteCloudVoiceTake(promptIdRaw: string): Promise<void> {
  const promptId = sanitizePromptId(promptIdRaw);
  ensureVoiceTables().prepare('DELETE FROM voice_dataset_takes WHERE prompt_id = ?').run(promptId);
  await rm(path.join(localDatasetWavsDir(), `${promptId}.wav`), { force: true }).catch(() => {});
  scheduleDatabaseCloudSync();
  scheduleCloudDatasetManifestUpload();
}

/**
 * Debounced upload of `voice-dataset/metadata.csv` & `voice-dataset/dataset_manifest.json` to Cloudflare R2
 * so `RoleFlip_Train_Bilingual_Voice_A100.ipynb` on Colab/RunPod can pull the entire 3–6 hour dataset
 * directly from R2 at cloud gigabit speed without manually exporting/uploading a 2 GB ZIP!
 */
export function scheduleCloudDatasetManifestUpload(): void {
  if (!getR2Config()) return;
  if (manifestSyncTimer) clearTimeout(manifestSyncTimer);
  manifestSyncTimer = setTimeout(() => {
    manifestSyncTimer = null;
    void pushDatasetManifestToR2().catch((err) => {
      console.warn('[voice-studio-store] R2 manifest sync warning:', err);
    });
  }, 2500);
}

export async function pushDatasetManifestToR2(): Promise<void> {
  if (!getR2Config()) return;
  const takes = listCloudVoiceTakes();
  if (!takes.length) return;

  const anchorCandidate =
    takes.find(
      (t) =>
        t.category === 'bilingual_stem' &&
        !t.clipped &&
        t.durationSec >= 5.5 &&
        t.durationSec <= 12.5,
    ) ||
    takes.find((t) => !t.clipped && t.durationSec >= 5 && t.durationSec <= 13) ||
    takes[0];

  const csvLines = takes.map((t) => {
    const cleanText = t.text.replace(/\|/g, ' ').replace(/\s+/g, ' ').trim();
    return `wavs/${t.promptId}.wav|${cleanText}`;
  });

  const totalSec = takes.reduce((s, t) => s + t.durationSec, 0);
  const manifest = {
    format: 'F5-TTS & VieNeu-TTS Bilingual 48kHz PCM WAV (Cloudflare R2 Direct Sync)',
    sampleRate: 48000,
    totalClips: takes.length,
    totalDurationSeconds: Number(totalSec.toFixed(2)),
    totalDurationHours: Number((totalSec / 3600).toFixed(3)),
    anchorPromptId: anchorCandidate.promptId,
    anchorR2Key: anchorCandidate.r2Key,
    anchorText: anchorCandidate.text.replace(/\|/g, ' ').replace(/\s+/g, ' ').trim(),
    takes: takes.map((t) => ({
      promptId: t.promptId,
      r2Key: t.r2Key,
      category: t.category,
      text: t.text,
      durationSec: t.durationSec,
      peakDb: t.peakDb,
      rmsDb: t.rmsDb,
      clipped: t.clipped,
      deviceLabel: t.deviceLabel || null,
      createdAt: t.createdAt,
    })),
    updatedAt: new Date().toISOString(),
  };

  await Promise.all([
    r2PutObject(
      'voice-dataset/metadata.csv',
      Buffer.from(csvLines.join('\n') + '\n', 'utf8'),
      'text/csv; charset=utf-8',
      'no-cache',
    ),
    r2PutObject(
      'voice-dataset/dataset_manifest.json',
      Buffer.from(JSON.stringify(manifest, null, 2), 'utf8'),
      'application/json; charset=utf-8',
      'no-cache',
    ),
  ]);
}
