import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { getR2Config, r2GetObjectBuffer, r2PresignedGetUrl, r2PutObject } from './cloud-storage';
import { flushDatabaseCloudSyncNow, scheduleDatabaseCloudSync } from './db-cloud-sync';
import {
  DEFAULT_VOICE_STUDIO_ID,
  FEIN_VOICE_PROFILES,
  getFeinVoiceProfile,
  normalizeFeinVoiceId,
  type FeinVoiceId,
} from './fein-voice-profiles';
import { AppError, db, getDataDirectory } from './store';
import { customVoiceUrl } from './vbee';
import type { VoicePromptCategory, VoicePromptItem } from './voice-dataset-prompts';

export interface CloudVoiceTakeMeta {
  voiceId?: FeinVoiceId;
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

export interface VoiceProfileStudioSummary {
  id: FeinVoiceId;
  shortName: string;
  fullName: string;
  className: string;
  teamRole: string;
  gender: 'male' | 'female';
  primaryEmail: string;
  pickerLabel: string;
  studioLabel: string;
  clipCount: number;
  totalDurationSec: number;
  anchorPromptId: string | null;
  hasCustomVoiceReady: boolean;
}

let voiceTablesDb: ReturnType<typeof db> | undefined;
const manifestSyncTimers = new Map<FeinVoiceId, ReturnType<typeof setTimeout>>();

function ensureVoiceTables() {
  const d = db();
  if (voiceTablesDb === d) return d;
  d.exec(`
    CREATE TABLE IF NOT EXISTS voice_dataset_takes (
      prompt_id TEXT PRIMARY KEY,
      category TEXT NOT NULL,
      data TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS voice_profile_takes (
      voice_id TEXT NOT NULL,
      prompt_id TEXT NOT NULL,
      category TEXT NOT NULL,
      data TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (voice_id, prompt_id)
    );
    CREATE TABLE IF NOT EXISTS voice_profile_anchors (
      voice_id TEXT PRIMARY KEY,
      prompt_id TEXT NOT NULL,
      r2_wav_key TEXT NOT NULL,
      anchor_text TEXT NOT NULL,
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
  voiceTablesDb = d;
  return d;
}

function localDatasetWavsDir(voiceId: FeinVoiceId = DEFAULT_VOICE_STUDIO_ID): string {
  if (voiceId === 'minh') {
    return path.join(getDataDirectory(), 'voice-dataset', 'wavs');
  }
  return path.join(getDataDirectory(), 'voice-datasets', voiceId, 'wavs');
}

function datasetR2Prefix(voiceId: FeinVoiceId): string {
  return getFeinVoiceProfile(voiceId).r2DatasetPrefix;
}

function modelR2Prefix(voiceId: FeinVoiceId): string {
  return getFeinVoiceProfile(voiceId).r2ModelPrefix;
}

export function sanitizePromptId(raw: string): string {
  const clean = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .slice(0, 80);
  if (!clean) throw new AppError('Mã câu thu âm (promptId) không hợp lệ.', 400);
  return clean;
}

export function listCloudVoiceTakes(rawVoiceId?: unknown): CloudVoiceTakeMeta[] {
  const voiceId = normalizeFeinVoiceId(rawVoiceId, DEFAULT_VOICE_STUDIO_ID);
  const d = ensureVoiceTables();
  const rows =
    voiceId === 'minh'
      ? (d
          .prepare('SELECT data FROM voice_dataset_takes ORDER BY prompt_id ASC')
          .all() as Array<{ data: string }>)
      : (d
          .prepare('SELECT data FROM voice_profile_takes WHERE voice_id = ? ORDER BY prompt_id ASC')
          .all(voiceId) as Array<{ data: string }>);

  const out: CloudVoiceTakeMeta[] = [];
  for (const row of rows) {
    try {
      const parsed = JSON.parse(String(row.data)) as CloudVoiceTakeMeta;
      const fallbackApiUrl = `/api/teacher/voice-studio/takes?voiceId=${encodeURIComponent(voiceId)}&promptId=${encodeURIComponent(parsed.promptId)}`;
      const freshUrl = getR2Config()
        ? r2PresignedGetUrl(parsed.r2Key, 7200) || parsed.audioUrl || fallbackApiUrl
        : fallbackApiUrl;
      out.push({ ...parsed, voiceId, audioUrl: freshUrl });
    } catch {
      // skip malformed row
    }
  }
  return out;
}

export function getVoiceProfileAnchorRecord(rawVoiceId: unknown): {
  voiceId: FeinVoiceId;
  promptId: string;
  r2WavKey: string;
  anchorText: string;
  updatedAt: string;
} | null {
  const voiceId = normalizeFeinVoiceId(rawVoiceId, DEFAULT_VOICE_STUDIO_ID);
  const row = ensureVoiceTables()
    .prepare(
      'SELECT voice_id, prompt_id, r2_wav_key, anchor_text, updated_at FROM voice_profile_anchors WHERE voice_id = ?',
    )
    .get(voiceId) as
    | {
        voice_id: FeinVoiceId;
        prompt_id: string;
        r2_wav_key: string;
        anchor_text: string;
        updated_at: string;
      }
    | undefined;
  if (!row) return null;
  return {
    voiceId: row.voice_id,
    promptId: row.prompt_id,
    r2WavKey: row.r2_wav_key,
    anchorText: row.anchor_text,
    updatedAt: row.updated_at,
  };
}

export function hasCustomVoiceProfileReady(rawVoiceId: unknown): boolean {
  const voiceId = normalizeFeinVoiceId(rawVoiceId, DEFAULT_VOICE_STUDIO_ID);
  if (voiceId === 'minh') return true;
  if (getVoiceProfileAnchorRecord(voiceId)) return true;
  const d = ensureVoiceTables();
  const row = d
    .prepare('SELECT COUNT(*) AS cnt FROM voice_profile_takes WHERE voice_id = ?')
    .get(voiceId) as { cnt: number } | undefined;
  return Number(row?.cnt || 0) > 0;
}

export function listAllVoiceProfilesSummary(): VoiceProfileStudioSummary[] {
  const d = ensureVoiceTables();
  return FEIN_VOICE_PROFILES.map((p) => {
    const takes = listCloudVoiceTakes(p.id);
    const totalDurationSec = Number(takes.reduce((s, t) => s + (Number(t.durationSec) || 0), 0).toFixed(1));
    const anchorRow = d
      .prepare('SELECT prompt_id FROM voice_profile_anchors WHERE voice_id = ?')
      .get(p.id) as { prompt_id: string } | undefined;
    return {
      id: p.id,
      shortName: p.shortName,
      fullName: p.fullName,
      className: p.className,
      teamRole: p.teamRole,
      gender: p.gender,
      primaryEmail: p.primaryEmail,
      pickerLabel: p.pickerLabel,
      studioLabel: p.studioLabel,
      clipCount: takes.length,
      totalDurationSec,
      anchorPromptId: anchorRow?.prompt_id || (p.id === 'minh' ? 'v3-unified-265ep' : takes[0]?.promptId || null),
      hasCustomVoiceReady: p.id === 'minh' || Boolean(anchorRow) || takes.length > 0,
    };
  });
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
  voiceId?: FeinVoiceId;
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
  const voiceId = normalizeFeinVoiceId(input.voiceId, DEFAULT_VOICE_STUDIO_ID);
  const promptId = sanitizePromptId(input.promptId);
  if (
    input.wavBytes.byteLength < 44 ||
    input.wavBytes.subarray(0, 4).toString('ascii') !== 'RIFF' ||
    input.wavBytes.subarray(8, 12).toString('ascii') !== 'WAVE'
  ) {
    throw new AppError('Dữ liệu âm thanh tải lên không đúng định dạng RIFF WAVE PCM.', 400);
  }

  const r2Key = `${datasetR2Prefix(voiceId)}/wavs/${promptId}.wav`;
  const wavDir = localDatasetWavsDir(voiceId);
  await mkdir(wavDir, { recursive: true });
  await writeFile(path.join(wavDir, `${promptId}.wav`), input.wavBytes);

  let audioUrl = `/api/teacher/voice-studio/takes?voiceId=${encodeURIComponent(voiceId)}&promptId=${encodeURIComponent(promptId)}`;
  if (getR2Config()) {
    audioUrl = await r2PutObject(r2Key, input.wavBytes, 'audio/wav', 'no-cache');
  }

  const meta: CloudVoiceTakeMeta = {
    voiceId,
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

  const d = ensureVoiceTables();
  if (voiceId === 'minh') {
    d.prepare(
      `INSERT INTO voice_dataset_takes (prompt_id, category, data, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(prompt_id) DO UPDATE SET
         category = excluded.category,
         data = excluded.data,
         updated_at = excluded.updated_at`,
    ).run(promptId, meta.category, JSON.stringify(meta), meta.createdAt);
  } else {
    d.prepare(
      `INSERT INTO voice_profile_takes (voice_id, prompt_id, category, data, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(voice_id, prompt_id) DO UPDATE SET
         category = excluded.category,
         data = excluded.data,
         updated_at = excluded.updated_at`,
    ).run(voiceId, promptId, meta.category, JSON.stringify(meta), meta.createdAt);

    // Auto-publish the first clean 3.5–13s take as live Fein Reference Voice Anchor so their voice works IMMEDIATELY!
    const existingAnchor = getVoiceProfileAnchorRecord(voiceId);
    if (!existingAnchor && !meta.clipped && meta.durationSec >= 3.2 && meta.durationSec <= 14) {
      void publishVoiceProfileAnchor(voiceId, promptId, input.wavBytes).catch(() => {});
    }
  }

  await flushDatabaseCloudSyncNow().catch(() => {});
  scheduleCloudDatasetManifestUpload(voiceId);
  return meta;
}

export async function getCloudVoiceTakeAudio(
  promptIdRaw: string,
  rawVoiceId?: unknown,
): Promise<Buffer | null> {
  const voiceId = normalizeFeinVoiceId(rawVoiceId, DEFAULT_VOICE_STUDIO_ID);
  const promptId = sanitizePromptId(promptIdRaw);
  const localPath = path.join(localDatasetWavsDir(voiceId), `${promptId}.wav`);
  if (existsSync(localPath)) {
    try {
      return await readFile(localPath);
    } catch {
      // fallback to R2
    }
  }
  if (getR2Config()) {
    return await r2GetObjectBuffer(`${datasetR2Prefix(voiceId)}/wavs/${promptId}.wav`);
  }
  return null;
}

export async function deleteCloudVoiceTake(
  promptIdRaw: string,
  rawVoiceId?: unknown,
): Promise<void> {
  const voiceId = normalizeFeinVoiceId(rawVoiceId, DEFAULT_VOICE_STUDIO_ID);
  const promptId = sanitizePromptId(promptIdRaw);
  const d = ensureVoiceTables();
  if (voiceId === 'minh') {
    d.prepare('DELETE FROM voice_dataset_takes WHERE prompt_id = ?').run(promptId);
  } else {
    d.prepare('DELETE FROM voice_profile_takes WHERE voice_id = ? AND prompt_id = ?').run(
      voiceId,
      promptId,
    );
  }
  await rm(path.join(localDatasetWavsDir(voiceId), `${promptId}.wav`), { force: true }).catch(() => {});
  await flushDatabaseCloudSyncNow().catch(() => {});
  scheduleCloudDatasetManifestUpload(voiceId);
}

/**
 * Publishes `ref_anchor.wav` + `ref_anchor.txt` + `training_status.json` for `voiceId` (`linh`, `hoang`, `vy`, or `minh`)
 * onto Cloudflare R2 (`voice-models/<voiceId>/...`) and triggers hot-reload on the Cloud Run GPU service!
 */
export async function publishVoiceProfileAnchor(
  rawVoiceId: unknown,
  preferredPromptId?: string,
  providedWavBytes?: Buffer,
): Promise<{
  voiceId: FeinVoiceId;
  anchorPromptId: string;
  anchorText: string;
  reloadedGpu: boolean;
}> {
  const voiceId = normalizeFeinVoiceId(rawVoiceId, DEFAULT_VOICE_STUDIO_ID);
  const takes = listCloudVoiceTakes(voiceId);
  if (!takes.length) {
    throw new AppError('Phòng thu này chưa có bản thu nào để kích hoạt giọng Fein.', 400);
  }

  const chosen =
    (preferredPromptId ? takes.find((t) => t.promptId === sanitizePromptId(preferredPromptId)) : undefined) ||
    takes.find(
      (t) =>
        t.category === 'bilingual_stem' &&
        !t.clipped &&
        t.durationSec >= 5.0 &&
        t.durationSec <= 12.5,
    ) ||
    takes.find((t) => !t.clipped && t.durationSec >= 3.8 && t.durationSec <= 13.5) ||
    takes[0];

  const wavBytes = providedWavBytes || (await getCloudVoiceTakeAudio(chosen.promptId, voiceId));
  if (!wavBytes || wavBytes.byteLength < 100) {
    throw new AppError('Không đọc được tệp WAV gốc của bản thu đã chọn.', 404);
  }

  const cleanText = chosen.text.replace(/\|/g, ' ').replace(/\s+/g, ' ').trim();
  const mdlPrefix = modelR2Prefix(voiceId);
  const anchorWavKey = `${mdlPrefix}/ref_anchor.wav`;
  const anchorTxtKey = `${mdlPrefix}/ref_anchor.txt`;
  const now = new Date().toISOString();

  if (getR2Config()) {
    const totalSec = takes.reduce((s, t) => s + t.durationSec, 0);
    const statusDoc = {
      state: 'completed',
      version: voiceId === 'minh' ? 'v3-unified-265ep' : `v4-${voiceId}-live-anchor`,
      voiceId,
      speakerName: getFeinVoiceProfile(voiceId).fullName,
      cleanClips: takes.filter((t) => !t.clipped).length,
      cleanMinutes: Number((totalSec / 60).toFixed(2)),
      anchorPromptId: chosen.promptId,
      updatedAt: now,
    };
    await Promise.all([
      r2PutObject(anchorWavKey, wavBytes, 'audio/wav', 'no-cache'),
      r2PutObject(anchorTxtKey, Buffer.from(cleanText + '\n', 'utf8'), 'text/plain; charset=utf-8', 'no-cache'),
      ...(voiceId !== 'minh'
        ? [
            r2PutObject(
              `${mdlPrefix}/training_status.json`,
              Buffer.from(JSON.stringify(statusDoc, null, 2), 'utf8'),
              'application/json; charset=utf-8',
              'no-cache',
            ),
          ]
        : []),
    ]);
  }

  ensureVoiceTables()
    .prepare(
      `INSERT INTO voice_profile_anchors (voice_id, prompt_id, r2_wav_key, anchor_text, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(voice_id) DO UPDATE SET
         prompt_id = excluded.prompt_id,
         r2_wav_key = excluded.r2_wav_key,
         anchor_text = excluded.anchor_text,
         updated_at = excluded.updated_at`,
    )
    .run(voiceId, chosen.promptId, anchorWavKey, cleanText, now);
  await flushDatabaseCloudSyncNow().catch(() => {});

  let reloadedGpu = false;
  const gpuBase = customVoiceUrl();
  if (gpuBase) {
    const apiKey = process.env.CUSTOM_TTS_API_KEY?.trim();
    try {
      const res = await fetch(`${gpuBase}/v1/reload?voice_id=${encodeURIComponent(voiceId)}`, {
        method: 'POST',
        headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : undefined,
        signal: AbortSignal.timeout(45_000),
      });
      reloadedGpu = res.ok;
    } catch {
      reloadedGpu = false;
    }
  }

  return {
    voiceId,
    anchorPromptId: chosen.promptId,
    anchorText: cleanText,
    reloadedGpu,
  };
}

export function scheduleCloudDatasetManifestUpload(rawVoiceId?: unknown): void {
  if (!getR2Config()) return;
  const voiceId = normalizeFeinVoiceId(rawVoiceId, DEFAULT_VOICE_STUDIO_ID);
  const existing = manifestSyncTimers.get(voiceId);
  if (existing) clearTimeout(existing);
  const timer = setTimeout(() => {
    manifestSyncTimers.delete(voiceId);
    void pushDatasetManifestToR2(voiceId).catch((err) => {
      console.warn(`[voice-studio-store:${voiceId}] R2 manifest sync warning:`, err);
    });
  }, 2500);
  manifestSyncTimers.set(voiceId, timer);
}

export async function pushDatasetManifestToR2(rawVoiceId?: unknown): Promise<void> {
  if (!getR2Config()) return;
  const voiceId = normalizeFeinVoiceId(rawVoiceId, DEFAULT_VOICE_STUDIO_ID);
  const profile = getFeinVoiceProfile(voiceId);
  const takes = listCloudVoiceTakes(voiceId);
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
    voiceId,
    speakerName: profile.fullName,
    speakerEmail: profile.primaryEmail,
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

  const prefix = datasetR2Prefix(voiceId);
  await Promise.all([
    r2PutObject(
      `${prefix}/metadata.csv`,
      Buffer.from(csvLines.join('\n') + '\n', 'utf8'),
      'text/csv; charset=utf-8',
      'no-cache',
    ),
    r2PutObject(
      `${prefix}/dataset_manifest.json`,
      Buffer.from(JSON.stringify(manifest, null, 2), 'utf8'),
      'application/json; charset=utf-8',
      'no-cache',
    ),
  ]);
}
