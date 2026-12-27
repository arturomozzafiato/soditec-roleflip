import { randomUUID } from 'node:crypto';
import { currentUser, requireTeacher } from '@/lib/auth';
import { body, field, route } from '@/lib/http';
import { listLibraries, saveLibrary } from '@/lib/lms-store';
import { parseMoodleXml } from '@/lib/moodle-xml';
import { escapeHtml } from '@/lib/safe-html';
import { AppError } from '@/lib/store';
import type { LibraryQuestion, QuestionLibrary } from '@/lib/lms-types';

/** Questions are plain text here and become HTML in a course, so `<b>` is shown as typed. */
function multipleChoice(input: {
  title: string;
  prompt: string;
  choices: string[];
  correctIndex: number;
  explanation: string;
  tags: string[];
}): LibraryQuestion {
  return {
    id: 'lq-' + randomUUID().slice(0, 8),
    title: input.title,
    tags: input.tags,
    type: 'problem',
    updatedAt: new Date().toISOString(),
    problem: {
      kind: 'multiple_choice',
      locationId: 'lib-q-' + randomUUID().slice(0, 8),
      weight: 1,
      maxAttempts: 3,
      showAnswer: 'never',
      promptHtml: escapeHtml(input.prompt),
      choices: input.choices,
      correctIndex: input.correctIndex,
      explanation: input.explanation,
    },
  };
}

export async function GET() {
  return route(async () => {
    await requireTeacher();
    return { libraries: listLibraries() };
  });
}

export async function POST(req: Request) {
  return route(async () => {
    await requireTeacher();
    const data = (await body(req)) as Record<string, unknown>;
    const action = String(data.action || 'create_library');

    if (action === 'create_library') {
      const creator = await currentUser();
      const lib: QuestionLibrary = {
        id: 'lib-' + randomUUID().slice(0, 8),
        org: field(data.org ?? 'SoDiTEC', 100, 'đơn vị'),
        name: field(data.name, 200, 'tên ngân hàng câu hỏi'),
        description: field(data.description ?? '', 1000, 'mô tả', true),
        users: creator ? [{ email: creator.email, role: 'admin' }] : [],
        questions: [],
      };
      return { library: saveLibrary(lib) };
    }

    const libId = String(data.libraryId || '');
    const lib = listLibraries().find((l) => l.id === libId);
    if (!lib) throw new AppError('Không tìm thấy ngân hàng câu hỏi.', 404);

    if (action === 'add_question') {
      const choices = (Array.isArray(data.choices) ? data.choices : []).map((c) => String(c).trim()).filter(Boolean);
      const correctIndex = Number(data.correctIndex);
      if (choices.length < 2 || choices.length > 8 || choices.some((c) => c.length > 1000))
        throw new AppError('Hãy nhập từ 2 đến 8 phương án trả lời.');
      if (new Set(choices).size !== choices.length) throw new AppError('Các phương án trả lời phải khác nhau.');
      if (!Number.isInteger(correctIndex) || correctIndex < 0 || correctIndex >= choices.length)
        throw new AppError('Hãy chọn đáp án đúng.');
      const tags = Array.isArray(data.tags) ? data.tags : String(data.tags || '').split(',');
      const q = multipleChoice({
        title: field(data.title, 300, 'tiêu đề câu hỏi'),
        prompt: field(data.prompt, 10_000, 'nội dung đề bài'),
        choices,
        correctIndex,
        explanation: field(data.explanation ?? '', 5000, 'lời giải', true),
        tags: Array.from(new Set(tags.map((t) => String(t).trim()).filter(Boolean))).slice(0, 20),
      });
      lib.questions.push(q);
      return { library: saveLibrary(lib), question: q };
    }

    if (action === 'delete_question') {
      const questionId = String(data.questionId || '').trim();
      if (!questionId) throw new AppError('Không tìm thấy mã câu hỏi cần xoá.');
      lib.questions = lib.questions.filter((q) => q.id !== questionId);
      return { library: saveLibrary(lib) };
    }

    if (action === 'manage_tag') {
      const op = String(data.op || '');
      const tag = String(data.tag || '').trim();
      const nextTag = String(data.nextTag || '').trim();
      if (!tag) throw new AppError('Vui lòng chọn nhãn (Tag) cần thao tác.');
      if ((op === 'clone' || op === 'rename') && !nextTag) {
        throw new AppError('Vui lòng nhập tên nhãn (Tag) mới cho thao tác này.');
      }
      for (const q of lib.questions) {
        if (op === 'clone' && nextTag && q.tags.includes(tag) && !q.tags.includes(nextTag)) {
          q.tags.push(nextTag);
        } else if (op === 'rename' && nextTag && q.tags.includes(tag)) {
          q.tags = Array.from(new Set(q.tags.map((t) => (t === tag ? nextTag : t))));
        } else if (op === 'delete') {
          q.tags = q.tags.filter((t) => t !== tag);
        }
      }
      return { library: saveLibrary(lib) };
    }

    if (action === 'import_moodle_xml') {
      const xml = String(data.xml || '').trim();
      if (!xml) {
        throw new AppError('Vui lòng dán mã nguồn Moodle XML trước khi chuyển đổi.');
      }
      const { questions, skipped } = parseMoodleXml(xml);
      // Replacing with an empty list would wipe the bank.
      if (!questions.length)
        throw new AppError('Không tìm thấy câu hỏi trắc nghiệm một đáp án đúng nào trong nội dung này.');
      const imported = questions.map((q) => multipleChoice({ ...q, tags: ['moodle-import'] }));
      if (data.mode === 'replace') lib.questions = imported;
      else lib.questions.push(...imported);
      return { library: saveLibrary(lib), importedCount: imported.length, skippedCount: skipped };
    }

    throw new AppError('Thao tác Library chưa được hỗ trợ.');
  });
}
