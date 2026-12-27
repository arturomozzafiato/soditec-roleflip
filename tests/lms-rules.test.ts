import assert from 'node:assert/strict';
import { test } from 'node:test';
import { learnerCourse, learnerPost, mergeCourseEdit } from '../lib/lms-course';
import {
  EXAM_GRACE_MS,
  examDeadline,
  findSubsection,
  gradeProblem,
  hasAnswer,
  isPastDue,
  missingPrerequisite,
  settledAttempt,
} from '../lib/lms-grading';
import { SEED_COURSES } from '../lib/lms-seed';
import type {
  LMSCourse,
  LMSEnrollment,
  ProblemData,
  ProblemKind,
  TimedExamAttempt,
  UnitComponent,
} from '../lib/lms-types';
import { parseMoodleXml } from '../lib/moodle-xml';
import { AppError } from '../lib/store';

const MINUTE = 60_000;
const status = (code: number) => (e: unknown) => e instanceof AppError && e.status === code;
const newCourse = (): LMSCourse => structuredClone(SEED_COURSES[0]);
const problem = (kind: ProblemKind, extra: Partial<ProblemData>): ProblemData => ({
  kind,
  locationId: 'p1',
  weight: 2,
  maxAttempts: null,
  showAnswer: 'finished',
  promptHtml: '',
  ...extra,
});
const component = (id: string, extra: Partial<UnitComponent>): UnitComponent => ({
  id,
  type: 'problem',
  title: id,
  ...extra,
});

const EXAM = 'sub-exam-0';
const attempt = (minutesAgo: number, extra: Partial<TimedExamAttempt> = {}): TimedExamAttempt => ({
  courseId: SEED_COURSES[0].id,
  studentId: 's1',
  subsectionId: EXAM,
  startedAt: new Date(Date.now() - minutesAgo * MINUTE).toISOString(),
  finishedAt: null,
  allowanceMinutes: 0,
  lockedSession: false,
  status: 'in_progress',
  ...extra,
});

test('number answers accept a decimal comma and the stated tolerance, and nothing outside it', () => {
  const pi = problem('numerical', { expectedNumber: 3.14, tolerancePercent: 0 });
  assert.equal(gradeProblem(pi, '3,14').score, 2);
  assert.equal(gradeProblem(pi, ' 3.14 ').score, 2);
  assert.equal(gradeProblem(pi, '3,15').score, 0);
  assert.equal(gradeProblem(pi, '').correct, false);
  const ten = problem('numerical', { expectedNumber: 3, tolerancePercent: 10 });
  assert.equal(gradeProblem(ten, '3,3').correct, true, 'the limit itself is inside');
  assert.equal(gradeProblem(ten, '3,31').correct, false);
  assert.equal(gradeProblem(problem('numerical', { expectedNumber: 0 }), '5').correct, false);
});

test('partial credit follows the number of mistakes', () => {
  const boxes = problem('checkbox_halves', { choices: ['a', 'b', 'c', 'd'], correctIndices: [0, 1] });
  assert.equal(gradeProblem(boxes, [0, 1]).score, 2);
  assert.equal(gradeProblem(boxes, [0]).score, 1);
  assert.equal(gradeProblem(boxes, [0, 1, 2]).score, 1);
  assert.equal(gradeProblem(boxes, [2, 3]).score, 0);
  assert.equal(gradeProblem(boxes, [0, 1, 2, 3]).score, 0, 'ticking everything earns nothing');
  const menus = problem('dropdown', {
    dropdownOptions: [
      { label: '1', options: ['x', 'y'], correct: 'x' },
      { label: '2', options: ['x', 'y'], correct: 'y' },
    ],
  });
  assert.equal(gradeProblem(menus, ['x', 'x']).score, 1);
  assert.equal(gradeProblem(menus, ['x', 'y']).correct, true);
});

test('text answers ignore spacing, letter case and the way accents are encoded', () => {
  const word = problem('text_input', { expectedText: 'Trung vị' });
  assert.equal(gradeProblem(word, '  trung   VỊ '.normalize('NFD')).correct, true);
  assert.equal(gradeProblem({ ...word, caseSensitive: true }, 'trung vị').correct, false);
  assert.equal(gradeProblem(problem('text_input', { expectedText: '' }), '').correct, false, 'no key, no points');
});

test('an empty answer does not count as an attempt', () => {
  const choice = problem('multiple_choice', { choices: ['a', 'b'], correctIndex: 0 });
  for (const nothing of [undefined, null, '', -1, 2, 0.5, '0']) assert.equal(hasAnswer(choice, nothing), false);
  assert.equal(hasAnswer(choice, 0), true);
  assert.equal(hasAnswer(problem('numerical', {}), 'abc'), false);
  assert.equal(hasAnswer(problem('checkbox_halves', {}), []), false);
  assert.equal(
    hasAnswer(problem('dropdown', { dropdownOptions: [{ label: '', options: ['x'], correct: 'x' }, { label: '', options: ['x'], correct: 'x' }] }), ['x']),
    false,
  );
});

test('an exam ends when its time is up, even when nobody hands it in', () => {
  const course = newCourse();
  const exam = findSubsection(course, EXAM);
  assert.equal(exam?.timedExamMinutes, 30);
  const running = attempt(10);
  assert.equal(examDeadline(exam, running), Date.parse(running.startedAt) + 30 * MINUTE);
  assert.equal(settledAttempt(course, running), running);

  const justOver = attempt(30 + EXAM_GRACE_MS / 2 / MINUTE);
  assert.equal(settledAttempt(course, justOver).status, 'in_progress', 'the last answers may still be on their way');

  const over = attempt(45);
  const settled = settledAttempt(course, over);
  assert.equal(settled.status, 'timed_out');
  assert.equal(Date.parse(settled.finishedAt ?? ''), Date.parse(over.startedAt) + 30 * MINUTE);

  assert.equal(settledAttempt(course, attempt(45, { allowanceMinutes: 20 })).status, 'in_progress');
  assert.equal(settledAttempt(course, attempt(45, { status: 'submitted' })).status, 'submitted');
});

test('due dates end with the day in Vietnam, and an extension replaces them', () => {
  const course: LMSCourse = { ...newCourse(), pacing: 'instructor' };
  const subsection = findSubsection(course, EXAM);
  assert.ok(subsection);
  const today = new Date(Date.now() + 7 * 60 * MINUTE).toISOString().slice(0, 10);
  assert.equal(isPastDue(course, { ...subsection, dueDate: '2020-01-01' }, null), true);
  assert.equal(isPastDue(course, { ...subsection, dueDate: today }, null), false);
  assert.equal(isPastDue(course, { ...subsection, dueDate: undefined }, null), false);
  assert.equal(isPastDue({ ...course, pacing: 'self' }, { ...subsection, dueDate: '2020-01-01' }, null), false);
  const extended = { dueExtensions: { [EXAM]: { newDueDate: '2999-01-01', reason: '' } } } as unknown as LMSEnrollment;
  assert.equal(isPastDue(course, { ...subsection, dueDate: '2020-01-01' }, extended), false);
});

test('a lesson stays closed until the one before it is finished', () => {
  const course = newCourse();
  course.advancedSettings.enablePrerequisites = true;
  const next = course.sections.flatMap((s) => s.subsections).find((s) => s.prerequisiteSubsectionId === EXAM);
  assert.ok(next);
  const open = (attempts: TimedExamAttempt[]) =>
    missingPrerequisite(course, next, { attempts, completedUnitIds: [], ratioOf: () => null }) === null;
  assert.equal(open([]), false);
  assert.equal(open([attempt(5)]), false);
  assert.equal(open([attempt(5, { status: 'reset' })]), false);
  assert.equal(open([attempt(5, { status: 'submitted' })]), true);
  assert.equal(open([attempt(45, { status: 'timed_out' })]), true);
});

test('a learner never receives answer keys, hidden lessons or classmates', () => {
  const course = newCourse();
  const secret = 'BI-MAT';
  const [section] = course.sections;
  const lesson = section.subsections.find((s) => !s.timedExamMinutes && !s.hideFromLearners);
  assert.ok(lesson);
  course.team = [{ email: secret }] as unknown as LMSCourse['team'];
  course.cohorts = [{ id: 'c', memberIds: [secret] }] as unknown as LMSCourse['cohorts'];
  course.advancedSettings.sebConfig.browserKey = secret;
  lesson.units = [
    {
      id: 'u-open',
      title: 'Đang mở',
      published: true,
      hideFromLearners: false,
      restrictedGroupIds: [],
      components: [
        component('c1', {
          problem: problem('multiple_choice', {
            choices: ['a', 'b'],
            correctIndex: 1,
            choiceExplanations: [secret, secret],
            explanation: secret,
            xmlSource: secret,
          }),
        }),
        component('c2', { problem: problem('text_input', { expectedText: secret }) }),
        component('c3', { problem: problem('numerical', { expectedNumber: 42_4242 }) }),
        component('c4', { problem: problem('dropdown', { dropdownOptions: [{ label: 'ô', options: ['x', 'y'], correct: 'y' }] }) }),
        component('c5', {
          type: 'coderunner',
          coderunner: {
            language: 'c',
            prompt: '',
            starterCode: '',
            solutionCode: secret,
            weight: 1,
            timeLimitSeconds: 1,
            showTestCaseInfo: 'none',
            testCases: [{ name: secret, input: secret, output: secret }],
          },
        }),
      ],
    },
    { id: 'u-draft', title: secret, published: false, hideFromLearners: false, restrictedGroupIds: [], components: [] },
    { id: 'u-hidden', title: secret, published: true, hideFromLearners: true, restrictedGroupIds: [], components: [] },
  ];

  const seen = learnerCourse(course);
  const sent = JSON.stringify(seen);
  for (const word of [secret, '424242', 'correctIndex', 'correctIndices', 'expectedText', 'expectedNumber', 'choiceExplanations'])
    assert.ok(!sent.includes(word), word);
  const sentLesson = findSubsection(seen, lesson.id);
  assert.deepEqual(sentLesson?.units.map((u) => u.id), ['u-open']);
  assert.equal(sentLesson?.units[0].components[3].problem?.dropdownOptions?.[0].correct, '');
  assert.ok(JSON.stringify(course).includes(secret), 'the stored course is left as it was');

  assert.equal(learnerPost({ authorId: '20239999' } as Parameters<typeof learnerPost>[0]).authorId, '');
});

test('exam questions arrive only after the clock has started', () => {
  const course = newCourse();
  const questions = (attempts: TimedExamAttempt[]) =>
    findSubsection(learnerCourse(course, attempts), EXAM)?.units.flatMap((u) => u.components).length ?? -1;
  assert.equal(questions([]), 0);
  assert.equal(questions([attempt(1, { status: 'reset' })]), 0);
  assert.ok(questions([attempt(1)]) > 0);
});

test('a broken course edit is refused and a missing field keeps its stored value', () => {
  const stored = newCourse();
  const kept = mergeCourseEdit(stored, { title: 'Tên mới', id: 'course-khac', la: 1 });
  assert.equal(kept.title, 'Tên mới');
  assert.equal(kept.id, stored.id);
  assert.deepEqual(kept.sections, stored.sections);
  assert.ok(!('la' in kept));

  const edited = (change: (course: LMSCourse) => void) => {
    const course = newCourse();
    change(course);
    return () => mergeCourseEdit(stored, course);
  };
  const firstUnit = (course: LMSCourse) => course.sections[0].subsections[0].units[0];
  const bad: Record<string, () => unknown> = {
    'no object': () => mergeCourseEdit(stored, null),
    'no title': () => mergeCourseEdit(stored, { title: '  ' }),
    'sections of the wrong kind': () => mergeCourseEdit(stored, { sections: {} }),
    'sections removed': () => mergeCourseEdit(stored, { sections: null }),
    'unreadable date': () => mergeCourseEdit(stored, { startDate: 'ngày mai' }),
    'the same id twice': edited((c) => c.sections.push(structuredClone(c.sections[0]))),
    'unknown component': edited((c) => firstUnit(c).components.push(component('x', { type: 'iframe' as never }))),
    'an answer outside the choices': edited((c) =>
      firstUnit(c).components.push(component('x', { problem: problem('multiple_choice', { choices: ['a', 'b'], correctIndex: 2 }) })),
    ),
    'one choice only': edited((c) =>
      firstUnit(c).components.push(component('x', { problem: problem('multiple_choice', { choices: ['a'], correctIndex: 0 }) })),
    ),
  };
  for (const [name, save] of Object.entries(bad)) assert.throws(save, status(400), name);
  assert.throws(() => mergeCourseEdit({ ...stored, revision: 4 }, { revision: 3, title: 'Cũ' }), status(409));
  assert.equal(mergeCourseEdit({ ...stored, revision: 4 }, { revision: 4, title: 'Mới' }).title, 'Mới');
});

test('Moodle questions keep their text, and questions with no single answer are skipped', () => {
  const answers = (fractions: number[]) =>
    fractions.map((f, i) => `<answer fraction="${f}" format="html"><text><![CDATA[<p>Đáp án ${i}</p>]]></text></answer>`).join('');
  const { questions, skipped } = parseMoodleXml(`<?xml version="1.0"?><quiz>
    <question type="category"><category><text>$course$/Chung</text></category></question>
    <question type="multichoice"><name><text>Câu 1</text></name>
      <questiontext format="html"><text><![CDATA[<p>Nếu a &lt; b &amp; b &lt; c thì <b>sao</b>?</p>]]></text></questiontext>
      <generalfeedback format="html"><text><![CDATA[Tính bắc cầu.]]></text></generalfeedback>${answers([0, 100, 0])}</question>
    <question type="multichoice"><name><text>Thẻ HTML</text></name>
      <questiontext format="plain_text"><text>Thẻ xuống dòng?</text></questiontext>
      <answer fraction="100" format="plain_text"><text>&lt;br&gt;</text></answer>
      <answer fraction="0" format="plain_text"><text>&lt;p&gt;</text></answer></question>
    <question type="multichoice"><name><text>Nhiều đáp án</text></name>
      <questiontext format="html"><text>Chọn hai</text></questiontext>${answers([50, 50, 0])}</question>
    <question type="essay"><name><text>Tự luận</text></name><questiontext format="html"><text>Viết</text></questiontext></question>
  </quiz>`);
  assert.equal(skipped, 2);
  assert.equal(questions.length, 2);
  assert.deepEqual(questions[0], {
    title: 'Câu 1',
    prompt: 'Nếu a < b & b < c thì sao ?',
    choices: ['Đáp án 0', 'Đáp án 1', 'Đáp án 2'],
    correctIndex: 1,
    explanation: 'Tính bắc cầu.',
  });
  assert.deepEqual(questions[1].choices, ['<br>', '<p>']);
});
