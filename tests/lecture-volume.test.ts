import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { DEFAULT_VOLUME, lectureMix, MUSIC_AT_FULL, savedVolume } from '../lib/lecture-volume';
import { hasUniformMp3Format } from '../lib/mp3-utils';

test('a first visit starts every volume slider at 100%', () => {
  assert.equal(DEFAULT_VOLUME, 100);
  for (const nothing of [null, '', '  ', 'abc']) assert.equal(savedVolume(nothing), 100);
  assert.equal(savedVolume('0'), 0);
  assert.equal(savedVolume('35.4'), 35);
  assert.equal(savedVolume('900'), 100);
});

test('music at 100% stays clearly under the lecture, and the main slider moves both', () => {
  assert.deepEqual(lectureMix(100, 100, 100), { lecture: 1, music: MUSIC_AT_FULL });
  assert.ok(MUSIC_AT_FULL > 0.05 && MUSIC_AT_FULL < 0.2);
  assert.deepEqual(lectureMix(50, 100, 100), { lecture: 0.5, music: MUSIC_AT_FULL / 2 });
  assert.deepEqual(lectureMix(100, 100, 0), { lecture: 1, music: 0 });
  assert.deepEqual(lectureMix(0, 100, 100), { lecture: 0, music: 0 });
});

test('the voice of the sample lessons plays to the end', () => {
  // Chrome stops at the first frame with another sample rate and leaves only the music.
  for (const [, src] of readFileSync('lib/dsa-demo.ts', 'utf8').matchAll(/"src": "(\/lessons\/[^"]+\.mp3)"/g)) {
    assert.ok(hasUniformMp3Format(readFileSync('public' + src)), src);
  }
});