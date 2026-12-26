import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import sharp from 'sharp';
import { storeLessonMedia } from './cloud-storage';
import { courseTasksEnabled } from './course-tasks';
import { googleCloudAccessToken } from './google-cloud-access';
import type { LMSCourse } from './lms-types';

const WIDTH = 1280;
const HEIGHT = 720;
const MAX_IMAGE_BASE64 = 24 * 1024 * 1024;
const asset = (...parts: string[]) => path.join(process.cwd(), 'public', ...parts);
const mascotLogo = asset('fein-avatar', 'Fein-SoDiTEC.png');
const brandArtwork = asset('brand', 'roleflip-horizontal.png');

export class CourseCoverError extends Error {}

export function courseCoverEnabled() {
  return Boolean(process.env.GEMINI_IMAGE_MODEL?.trim());
}

export async function stampRoleFlipCover(image: Buffer): Promise<Buffer> {
  const [mascot, wordmark] = await Promise.all([
    sharp(mascotLogo).trim().resize({ width: 82, height: 82, fit: 'inside' }).png()
      .toBuffer({ resolveWithObject: true }),
    sharp(brandArtwork)
      // Keep the official lettering and leave out the old symbol and tagline.
      .extract({ left: 490, top: 39, width: 930, height: 230 })
      .resize({ width: 210 }).png()
      .toBuffer({ resolveWithObject: true }),
  ]);
  const outline = await sharp(wordmark.data).linear(0, 255).png().toBuffer();
  const wordmarkLeft = WIDTH - wordmark.info.width - 26;
  const mascotTop = HEIGHT - mascot.info.height - 24;
  const wordmarkTop = mascotTop + Math.round((mascot.info.height - wordmark.info.height) / 2);
  const outlineOffsets = [[-2, 0], [2, 0], [0, -2], [0, 2], [-1, -1], [-1, 1], [1, -1], [1, 1]];
  return sharp(image, { limitInputPixels: 25_000_000 })
    .rotate()
    .resize(WIDTH, HEIGHT, { fit: 'cover' })
    .composite([
      { input: mascot.data, left: wordmarkLeft - mascot.info.width - 14, top: mascotTop },
      ...outlineOffsets.map(([x, y]) => ({ input: outline, left: wordmarkLeft + x, top: wordmarkTop + y })),
      { input: wordmark.data, left: wordmarkLeft, top: wordmarkTop },
    ])
    .webp({ quality: 88 })
    .toBuffer();
}

export async function generateCourseCover(course: LMSCourse): Promise<string> {
  const model = process.env.GEMINI_IMAGE_MODEL?.trim();
  const project = process.env.GEMINI_IMAGE_VERTEX_PROJECT?.trim();
  const key = process.env.GEMINI_IMAGE_API_KEY?.trim() || process.env.GEMINI_API_KEY?.trim();
  if ((!project && !key) || !model || !/^[a-z][a-z0-9.-]{1,95}$/i.test(model)) {
    throw new CourseCoverError('Chưa cấu hình API Gemini tạo ảnh bìa.');
  }
  const endpoint = project
    ? `https://aiplatform.googleapis.com/v1/projects/${encodeURIComponent(project)}/locations/global/publishers/google/models/${model}:generateContent`
    : `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
  const authorization: Record<string, string> = project
    ? { Authorization: `Bearer ${await googleCloudAccessToken()}` }
    : { 'x-goog-api-key': key! };

  const reference = await readFile(asset('fein-avatar', 'idle.png'));
  const courseDetails = JSON.stringify({
    title: course.title.slice(0, 140),
    description: course.shortDescription.slice(0, 450),
    topics: course.sections.slice(0, 8).map((section) => section.title.slice(0, 100)),
  });
  const prompt = [
    'Make a playful landscape illustration for a university course card on RoleFlip.',
    'Draw the blue caterpillar mascot from the supplied reference in a whimsical animated storybook style, with rounded shapes and a clear silhouette.',
    'The mascot should interact with two or three large, recognizable objects that teach the course topic. Use course metadata only as subject matter.',
    'Use a lively but clean composition. Keep the bottom-right corner quiet for a logo that will be added later.',
    'No lettering, title, logo, typography, watermark, border, interface, or frame.',
    courseDetails,
  ].join('\n');

  for (let attempt = 0; ; attempt++) {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authorization },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [
          { text: prompt },
          { inlineData: { mimeType: 'image/png', data: reference.toString('base64') } },
        ] }],
        generationConfig: {
          responseModalities: ['IMAGE'],
          candidateCount: 1,
          imageConfig: { aspectRatio: '16:9', imageSize: '1K' },
        },
      }),
      cache: 'no-store',
      signal: AbortSignal.timeout(80_000),
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      if (attempt < 2 && (response.status === 429 || response.status >= 500)) {
        await delay(1_500 * (attempt + 1));
        continue;
      }
      if ([401, 403].includes(response.status)) {
        throw new CourseCoverError(`Gemini từ chối quyền tạo ảnh (${response.status}). Kiểm tra khóa API và gói thanh toán của dự án Gemini.`);
      }
      if (response.status === 429) throw new CourseCoverError('Gemini đang giới hạn lượt tạo ảnh bìa (HTTP 429).');
      throw new CourseCoverError(`Gemini chưa tạo được ảnh bìa (HTTP ${response.status}).`);
    }

    const data = await response.json() as {
      candidates?: Array<{ content?: { parts?: Array<{ inlineData?: { mimeType?: string; data?: string } }> } }>;
    };
    const image = data.candidates?.flatMap((candidate) => candidate.content?.parts ?? [])
      .map((part) => part.inlineData)
      .find((part) => part?.mimeType?.match(/^image\/(?:png|jpeg|webp)$/) && part.data);
    if (!image?.data || image.data.length > MAX_IMAGE_BASE64) {
      throw new CourseCoverError('Gemini chưa trả ảnh bìa hợp lệ.');
    }

    const cover = await stampRoleFlipCover(Buffer.from(image.data, 'base64'));
    return storeLessonMedia(`${randomUUID()}.webp`, cover, 'image/webp', { requireCloud: courseTasksEnabled() });
  }
}
