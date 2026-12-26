import assert from 'node:assert/strict';
import test from 'node:test';
import { demo } from '../lib/demo';
import {
  findLatestSessionForLesson,
  recordTurn,
  startSession,
  updateSessionPosition,
} from '../lib/store';

test('session persists passed checkpoints and lastPositionSec across owner and userId', () => {
  const owner = `owner-resume-${Date.now()}`;
  const userId = `user-resume-${Date.now()}`;
  const s = startSession(demo.id, 'Minh', owner, { userId });
  const cp0 = demo.checkpoints[0];
  assert.ok(cp0);

  const afterTurn = recordTurn(
    owner,
    s.id,
    'req-resume-1',
    {
      checkpointId: cp0.id,
      answer: 'Ta cộng tất cả lại rồi chia đều cho số phần tử.',
      evaluation: {
        status: 'understood',
        evidence: 'Slide 1',
        feedback: 'Chính xác!',
        engine: 'local',
      },
    },
    0,
    userId,
  );
  assert.deepEqual(afterTurn.completed, [cp0.id]);
  assert.ok((afterTurn.lastPositionSec ?? 0) >= cp0.at);

  const afterSeek = updateSessionPosition(s.id, cp0.at + 14.5, owner, userId);
  assert.equal(afterSeek.lastPositionSec, Number((cp0.at + 14.5).toFixed(2)));

  // Restore by owner
  const byOwner = findLatestSessionForLesson(demo.id, owner, undefined);
  assert.equal(byOwner?.id, s.id);
  assert.deepEqual(byOwner?.completed, [cp0.id]);
  assert.equal(byOwner?.lastPositionSec, Number((cp0.at + 14.5).toFixed(2)));

  // Restore by userId even when browser owner cookie changed
  const byUser = findLatestSessionForLesson(demo.id, 'different-owner', userId);
  assert.equal(byUser?.id, s.id);
  assert.deepEqual(byUser?.completed, [cp0.id]);
});
