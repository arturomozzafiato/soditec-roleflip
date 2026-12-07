import { createHash, createHmac } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { mediaDirectory } from './ingest';

export interface R2Config {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucketName: string;
  publicBaseUrl: string | null;
}

export function getR2Config(): R2Config | null {
  const accountId = process.env.R2_ACCOUNT_ID?.trim();
  const accessKeyId = process.env.R2_ACCESS_KEY_ID?.trim();
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY?.trim();
  const bucketName = process.env.R2_BUCKET_NAME?.trim();
  if (!accountId || !accessKeyId || !secretAccessKey || !bucketName) return null;
  const pub = process.env.R2_PUBLIC_BASE_URL?.trim().replace(/\/+$/, '') || null;
  return { accountId, accessKeyId, secretAccessKey, bucketName, publicBaseUrl: pub };
}

export function isCloudStorageConfigured(): boolean {
  return Boolean(getR2Config());
}

function sha256Hex(data: Buffer | string): string {
  return createHash('sha256').update(data).digest('hex');
}

function hmac(key: Buffer | string, data: string): Buffer {
  return createHmac('sha256', key).update(data, 'utf8').digest();
}

function amzDates(now = new Date()): { amzDate: string; dateStamp: string } {
  const iso = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  return { amzDate: iso, dateStamp: iso.slice(0, 8) };
}

function encodeRfc3986(str: string): string {
  return encodeURIComponent(str).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
}

function canonicalKeyPath(bucket: string, objectKey: string): string {
  const segments = [bucket, ...objectKey.split('/').filter(Boolean)];
  return '/' + segments.map(encodeRfc3986).join('/');
}

function signingKey(secret: string, dateStamp: string, region = 'auto', service = 's3'): Buffer {
  const kDate = hmac('AWS4' + secret, dateStamp);
  const kRegion = hmac(kDate, region);
  const kService = hmac(kRegion, service);
  return hmac(kService, 'aws4_request');
}

/** Upload an object directly to Cloudflare R2 via AWS Signature V4 (zero SDK bloat). */
export async function r2PutObject(
  objectKey: string,
  body: Buffer,
  contentType: string,
  cacheControl = 'public, max-age=31536000, immutable',
): Promise<string> {
  const cfg = getR2Config();
  if (!cfg) throw new Error('Cloudflare R2 chưa được cấu hình.');

  const host = `${cfg.accountId}.r2.cloudflarestorage.com`;
  const canonicalUri = canonicalKeyPath(cfg.bucketName, objectKey);
  const { amzDate, dateStamp } = amzDates();
  const payloadHash = sha256Hex(body);

  const headers: Record<string, string> = {
    'cache-control': cacheControl,
    'content-type': contentType,
    host,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
  };
  const signedHeaderNames = Object.keys(headers).sort();
  const canonicalHeaders = signedHeaderNames.map((k) => `${k}:${headers[k]}\n`).join('');
  const signedHeaders = signedHeaderNames.join(';');

  const canonicalRequest = [
    'PUT',
    canonicalUri,
    '',
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const credentialScope = `${dateStamp}/auto/s3/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n');

  const signature = createHmac('sha256', signingKey(cfg.secretAccessKey, dateStamp))
    .update(stringToSign, 'utf8')
    .digest('hex');

  const authHeader = `AWS4-HMAC-SHA256 Credential=${cfg.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

  const res = await fetch(`https://${host}${canonicalUri}`, {
    method: 'PUT',
    headers: {
      ...headers,
      Authorization: authHeader,
    },
    body: new Uint8Array(body),
    signal: AbortSignal.timeout(60_000),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`R2 upload failed (${res.status}): ${errText.slice(0, 240)}`);
  }

  if (cfg.publicBaseUrl) {
    return `${cfg.publicBaseUrl}/${objectKey.replace(/^\/+/, '')}`;
  }
  return `/api/media/${path.posix.basename(objectKey)}`;
}

/** Generate a presigned GET URL for Cloudflare R2 (used when R2_PUBLIC_BASE_URL is not set). */
export function r2PresignedGetUrl(objectKey: string, expiresSeconds = 3600): string | null {
  const cfg = getR2Config();
  if (!cfg) return null;
  if (cfg.publicBaseUrl) {
    return `${cfg.publicBaseUrl}/${objectKey.replace(/^\/+/, '')}`;
  }

  const host = `${cfg.accountId}.r2.cloudflarestorage.com`;
  const canonicalUri = canonicalKeyPath(cfg.bucketName, objectKey);
  const { amzDate, dateStamp } = amzDates();
  const credentialScope = `${dateStamp}/auto/s3/aws4_request`;

  const queryParams: Record<string, string> = {
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
    'X-Amz-Credential': `${cfg.accessKeyId}/${credentialScope}`,
    'X-Amz-Date': amzDate,
    'X-Amz-Expires': String(expiresSeconds),
    'X-Amz-SignedHeaders': 'host',
  };
  const canonicalQuery = Object.keys(queryParams)
    .sort()
    .map((k) => `${encodeRfc3986(k)}=${encodeRfc3986(queryParams[k])}`)
    .join('&');

  const canonicalRequest = [
    'GET',
    canonicalUri,
    canonicalQuery,
    `host:${host}\n`,
    'host',
    'UNSIGNED-PAYLOAD',
  ].join('\n');

  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n');

  const signature = createHmac('sha256', signingKey(cfg.secretAccessKey, dateStamp))
    .update(stringToSign, 'utf8')
    .digest('hex');

  return `https://${host}${canonicalUri}?${canonicalQuery}&X-Amz-Signature=${signature}`;
}

export async function r2GetObjectBuffer(objectKey: string): Promise<Buffer | null> {
  const url = r2PresignedGetUrl(objectKey, 300);
  if (!url) return null;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(30_000), cache: 'no-store' });
    if (!res.ok) return null;
    return Buffer.from(await res.arrayBuffer());
  } catch {
    return null;
  }
}

/**
 * Store a lesson media asset (MP3 narration or MP4 video).
 * Automatically uploads to Cloudflare R2 in production (returning CDN URL or /api/media/<fileName>),
 * and also caches locally for instant local dev / fallback.
 */
export async function storeLessonMedia(
  fileName: string,
  bytes: Buffer,
  contentType: string,
): Promise<string> {
  await mkdir(mediaDirectory(), { recursive: true });
  await writeFile(path.join(mediaDirectory(), fileName), bytes);

  if (getR2Config()) {
    try {
      return await r2PutObject(`media/${fileName}`, bytes, contentType);
    } catch (err) {
      console.warn('[cloud-storage] R2 upload fallback to local media:', err);
    }
  }
  return `/api/media/${fileName}`;
}

/**
 * Per-sentence TTS cache (local + Cloudflare R2) so editing 1 line in a 15-minute lecture
 * re-synthesizes ONLY that 1 sentence in ~2 seconds!
 */
export async function getCachedStepTts(cacheKey: string): Promise<Buffer | null> {
  const cacheDir = path.join(mediaDirectory(), 'tts-cache');
  const localPath = path.join(cacheDir, `${cacheKey}.mp3`);
  if (existsSync(localPath)) {
    try {
      return await readFile(localPath);
    } catch {
      // continue to R2
    }
  }
  if (getR2Config()) {
    const remote = await r2GetObjectBuffer(`tts-cache/${cacheKey}.mp3`);
    if (remote && remote.byteLength > 128) {
      await mkdir(cacheDir, { recursive: true }).catch(() => {});
      await writeFile(localPath, remote).catch(() => {});
      return remote;
    }
  }
  return null;
}

export async function putCachedStepTts(cacheKey: string, mp3Bytes: Buffer): Promise<void> {
  const cacheDir = path.join(mediaDirectory(), 'tts-cache');
  await mkdir(cacheDir, { recursive: true });
  await writeFile(path.join(cacheDir, `${cacheKey}.mp3`), mp3Bytes);
  if (getR2Config()) {
    await r2PutObject(`tts-cache/${cacheKey}.mp3`, mp3Bytes, 'audio/mpeg').catch(() => {});
  }
}
