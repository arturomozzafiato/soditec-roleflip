import { mkdtemp, readFile, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { getR2Config, r2DeleteObject, r2PresignedGetUrl } from '../lib/cloud-storage';
import { restoreDatabaseFromR2IfNeeded } from '../lib/db-cloud-sync';
import type { CourseGenerationJob } from '../lib/course-generator';
import type { LMSCourse } from '../lib/lms-types';
import type { Lesson } from '../lib/types';

type Target = {
  courseId: string;
  jobId: string;
  lessons: { id: string; src: string }[];
};

const mp3Name = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}\.mp3$/i;
const mediaNames = /[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}\.mp3\b/gi;

function audioKey(raw: string, appOrigin: string, cdnOrigin: string): string {
  const url = new URL(raw, appOrigin);
  const prefix = url.origin === cdnOrigin ? '/media/' : url.origin === appOrigin ? '/api/media/' : '';
  const name = url.pathname.slice(prefix.length);
  if (!prefix || !url.pathname.startsWith(prefix) || !mp3Name.test(name) || url.search || url.hash) {
    throw new Error('Unexpected stored audio URL');
  }
  return `media/${name}`;
}

async function inParallel<T>(values: T[], operation: (value: T) => Promise<void>) {
  let index = 0;
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (index < values.length) await operation(values[index++]);
  }));
}

async function probe(key: string): Promise<Response> {
  const url = r2PresignedGetUrl(key, 180);
  if (!url) throw new Error('Cannot verify durable R2 audio');
  return fetch(url, { headers: { Range: 'bytes=0-0' }, signal: AbortSignal.timeout(15_000) });
}

async function main() {
  const manifest = process.argv[2];
  const config = getR2Config();
  if (!manifest || !config?.publicBaseUrl || !process.env.ROLEFLIP_COOKIE_SECRET) {
    throw new Error('Course audio manifest, R2 and database credentials are required');
  }
  const targets = JSON.parse(await readFile(manifest, 'utf8')) as Target[];
  const appOrigin = new URL(process.env.PUBLIC_ORIGIN ?? '').origin;
  const cdnOrigin = new URL(config.publicBaseUrl).origin;
  const lessonIds = targets.flatMap((target) => target.lessons.map((lesson) => lesson.id));
  if (!targets.length || !lessonIds.length || new Set(lessonIds).size !== lessonIds.length) {
    throw new Error('The retirement manifest must contain distinct, explicit lesson IDs');
  }

  const folder = await mkdtemp(path.join(tmpdir(), 'roleflip-retire-audio-'));
  const snapshot = path.join(folder, 'roleflip.sqlite');
  Object.assign(process.env, {
    ROLEFLIP_DATA_DIR: folder, NODE_TEST_CONTEXT: 'child-v8', K_SERVICE: 'roleflip-audio-maintenance',
  });
  const retired = new Set<string>();
  const replacements = new Set<string>();
  try {
    await restoreDatabaseFromR2IfNeeded();
    const db = new DatabaseSync(snapshot, { readOnly: true });
    try {
      const lessonRow = db.prepare('SELECT data FROM lessons WHERE id = ?');
      const courseRow = db.prepare('SELECT data FROM lms_courses WHERE id = ?');
      const jobRow = db.prepare('SELECT data FROM course_jobs WHERE id = ?');
      for (const target of targets) {
        const course = JSON.parse(String(courseRow.get(target.courseId)?.data)) as LMSCourse;
        const job = JSON.parse(String(jobRow.get(target.jobId)?.data)) as CourseGenerationJob;
        if (!course.published || !course.bannerUrl || job.courseId !== course.id ||
            job.status !== 'completed' || job.completedLessons !== target.lessons.length) {
          throw new Error(`Course ${course.number} has incomplete cloud output`);
        }
        const currentIds = new Set(job.lessons.map((lesson) => lesson.lessonId));
        for (const original of target.lessons) {
          const latest = JSON.parse(String(lessonRow.get(original.id)?.data)) as Lesson;
          if (!currentIds.has(original.id) || !latest.published || latest.video.kind !== 'whiteboard' ||
              !latest.feinVoiceVersion?.startsWith('verified-speaker-v1|linh|') ||
              !job.retiredAudioUrls?.includes(original.src)) {
            throw new Error(`Lesson ${original.id} has no verified replacement and retirement record`);
          }
          const oldKey = audioKey(original.src, appOrigin, cdnOrigin);
          const newKey = audioKey(latest.video.src, appOrigin, cdnOrigin);
          if (oldKey === newKey) throw new Error(`Lesson ${original.id} still uses its old file`);
          retired.add(oldKey);
          replacements.add(newKey);
        }
      }
      if (retired.size !== lessonIds.length || replacements.size !== lessonIds.length) {
        throw new Error('The number of old and new audio objects does not match the approved batch');
      }
      for (const row of db.prepare('SELECT data FROM lessons UNION ALL SELECT data FROM lms_courses').iterate()) {
        for (const name of String(row.data).match(mediaNames) ?? []) {
          if (retired.has(`media/${name}`)) throw new Error('An old audio object is still referenced by a lesson or course');
        }
      }
    } finally {
      db.close();
    }

    await inParallel([...replacements], async (key) => {
      const response = await probe(key);
      await response.body?.cancel();
      if (![200, 206].includes(response.status) || response.headers.get('content-type') !== 'audio/mpeg') {
        throw new Error(`Replacement audio failed R2 validation (HTTP ${response.status})`);
      }
    });
    console.log(JSON.stringify({ verifiedLinh: replacements.size, eligibleOldFiles: retired.size }));
    if (process.env.ROLEFLIP_AUDIO_RETIRE_MODE !== 'apply') return;

    await inParallel([...retired], async (key) => {
      await r2DeleteObject(key);
      const response = await probe(key);
      await response.body?.cancel();
      if (response.status !== 404) throw new Error(`Old audio has not been removed (HTTP ${response.status})`);
    });
    console.log(JSON.stringify({ removedOldFiles: retired.size, preservedReplacementFiles: replacements.size }));
  } finally {
    await unlink(snapshot).catch(() => {});
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
