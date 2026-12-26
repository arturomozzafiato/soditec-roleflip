import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { r2PresignedGetUrl } from '@/lib/cloud-storage';
import { mediaDirectory } from '@/lib/ingest';
import { buildSilentMp3Frames } from '@/lib/mp3-utils';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
type RouteContext = { params: Promise<{ name: string }> };

function byteRange(header: string, size: number): [number, number] | null {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header.trim());
  if (!match || (!match[1] && !match[2]) || size <= 0) return null;
  const lastByte = size - 1;
  if (!match[1]) {
    const suffix = Number(match[2]);
    return Number.isSafeInteger(suffix) && suffix > 0 ? [Math.max(0, size - suffix), lastByte] : null;
  }
  const start = Number(match[1]);
  const end = match[2] ? Math.min(Number(match[2]), lastByte) : lastByte;
  return Number.isSafeInteger(start) && start < size && start <= end ? [start, end] : null;
}

const MIME_BY_EXT: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.webp': 'image/webp',
};

async function serve(request: Request, { params }: RouteContext, head: boolean) {
  const { name } = await params;

  // Dynamic zero-disk MPEG Layer III stream for seeded interactive whiteboard lessons
  const seedMatch = /^seed-(\d{1,4})s\.mp3$/i.exec(name);
  if (seedMatch) {
    const secs = Math.min(1800, Math.max(5, Number(seedMatch[1])));
    const built = buildSilentMp3Frames(secs, 24000, 2, 3);
    const total = built.bytes.byteLength;
    const headers = new Headers({
      'Accept-Ranges': 'bytes',
      'Content-Type': 'audio/mpeg',
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'public, max-age=86400',
    });
    const range = request.headers.get('range');
    let start = 0;
    let end = total - 1;
    if (range) {
      const bounds = byteRange(range, total);
      if (!bounds) {
        headers.set('Content-Range', 'bytes */' + total);
        return new Response(null, { status: 416, headers });
      }
      [start, end] = bounds;
      headers.set('Content-Range', `bytes ${start}-${end}/${total}`);
    }
    headers.set('Content-Length', String(end - start + 1));
    return new Response(head ? null : new Uint8Array(built.bytes.subarray(start, end + 1)), {
      status: range ? 206 : 200,
      headers,
    });
  }

  if (!/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}\.(mp4|mp3|wav|webp)$/i.test(name))
    return new Response(null, { status: 404 });

  const filePath = path.join(mediaDirectory(), name);
  const file = await stat(filePath).catch(() => null);

  if (!file?.isFile()) {
    const r2Url = r2PresignedGetUrl(`media/${name}`, 3600);
    if (r2Url) {
      return Response.redirect(r2Url, 302);
    }
    return new Response(null, { status: 404 });
  }

  const ext = path.extname(name).toLowerCase();
  const contentType = MIME_BY_EXT[ext] || 'application/octet-stream';
  const etag = '"' + name + '"';
  const headers = new Headers({
    'Accept-Ranges': 'bytes',
    'Content-Type': contentType,
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'private, max-age=86400',
    ETag: etag,
    'Last-Modified': file.mtime.toUTCString(),
  });
  if (request.headers.get('if-none-match') === etag) return new Response(null, { status: 304, headers });
  const ifRange = request.headers.get('if-range');
  const range =
    !ifRange || ifRange === etag || ifRange === file.mtime.toUTCString()
      ? request.headers.get('range')
      : null;
  let start = 0,
    end = file.size - 1;
  if (range) {
    const bounds = byteRange(range, file.size);
    if (!bounds) {
      headers.set('Content-Range', 'bytes */' + file.size);
      return new Response(null, { status: 416, headers });
    }
    [start, end] = bounds;
    headers.set('Content-Range', `bytes ${start}-${end}/${file.size}`);
  }
  headers.set('Content-Length', String(end - start + 1));
  const body =
    head || !file.size
      ? null
      : (Readable.toWeb(createReadStream(filePath, { start, end })) as ReadableStream<Uint8Array>);
  return new Response(body, { status: range ? 206 : 200, headers });
}

export function GET(request: Request, context: RouteContext) {
  return serve(request, context, false);
}
export function HEAD(request: Request, context: RouteContext) {
  return serve(request, context, true);
}
