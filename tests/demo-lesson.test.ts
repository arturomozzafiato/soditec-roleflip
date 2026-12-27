import test from 'node:test';
import assert from 'node:assert/strict';
import { demoBoard, demoKeyLine, demoModelAnswer, demoReply, demoSeconds, demoTimings } from '../lib/demo-lesson';

test('the sample lesson accepts an answer only when it names both the middle and the number', () => {
  for (const answer of [
    demoModelAnswer,
    'trung vi la 6 vi no dung giua day',
    'Không phải 28 đâu, trung vị là 6 vì nó ở vị trí thứ ba',
    'Số đứng giữa là sáu',
    'Trung vị là 28 là sai, phải là 6, số ở giữa',
    '28 là trung vị là sai, số đứng giữa là 6',
  ])
    assert.equal(demoReply(answer).understood, true, answer);

  for (const answer of [
    'Trung vị là 28',
    'trung vị bằng 28 vì đứng giữa',
    '28 là trung vị vì nằm giữa 6 và 100',
    'Đúng rồi, 28 là trung vị, 6 là số giữa sai',
    '6 không phải là số ở giữa',
    'là 6',
    'lấy số đứng giữa',
    'Lấy số đứng giữa sau khi sắp xếp',
    'số đứng giữa, chứ không phải 6',
    'số đứng giữa là 60',
    'cộng lại chia cho 5',
    'không biết',
  ])
    assert.equal(demoReply(answer).understood, false, answer);
});

test("the sample board's times cover its steps, and the line that Fein circles is on it", () => {
  const steps = demoBoard.boards.flatMap((board) => board.steps);
  assert.equal(demoTimings.length, steps.length);
  assert.equal(demoTimings.at(-1)?.end, demoSeconds);
  demoTimings.forEach((time, i) => {
    assert.ok(time.end > time.start);
    if (i) assert.equal(time.start, demoTimings[i - 1].end);
  });
  assert.ok(steps.some((step) => step.action.text?.startsWith(demoKeyLine)));
});
