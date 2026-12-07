import { randomUUID } from 'node:crypto';
import { requireTeacher } from '@/lib/auth';
import { body, route } from '@/lib/http';
import { listLibraries, saveLibrary } from '@/lib/lms-store';
import { AppError } from '@/lib/store';
import type { LibraryQuestion, QuestionLibrary } from '@/lib/lms-types';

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
      const name = String(data.name || '').trim();
      const org = String(data.org || 'SoDiTEC').trim();
      if (!name) throw new AppError('Vui lòng nhập tên ngân hàng câu hỏi.');
      const lib: QuestionLibrary = {
        id: 'lib-' + randomUUID().slice(0, 8),
        org,
        name,
        description: String(data.description || ''),
        users: [{ email: 'giangvien@hust.edu.vn', role: 'admin' }],
        questions: [],
      };
      return { library: saveLibrary(lib) };
    }

    const libId = String(data.libraryId || '');
    const lib = listLibraries().find((l) => l.id === libId);
    if (!lib) throw new AppError('Không tìm thấy ngân hàng câu hỏi.', 404);

    if (action === 'add_question') {
      const title = String(data.title || '').trim();
      const prompt = String(data.prompt || '').trim();
      if (!title || !prompt) {
        throw new AppError('Vui lòng nhập đầy đủ tiêu đề và nội dung đề bài câu hỏi.');
      }
      const q: LibraryQuestion = {
        id: 'lq-' + randomUUID().slice(0, 8),
        title,
        tags: Array.isArray(data.tags)
          ? (data.tags as string[]).map((t) => t.trim()).filter(Boolean)
          : String(data.tags || '')
              .split(',')
              .map((t) => t.trim())
              .filter(Boolean),
        type: 'problem',
        updatedAt: new Date().toISOString(),
        problem: {
          kind: 'multiple_choice',
          locationId: 'lib-q-' + randomUUID().slice(0, 8),
          weight: 1,
          maxAttempts: null,
          showAnswer: 'always',
          promptHtml: prompt,
          choices: Array.isArray(data.choices) ? (data.choices as string[]) : ['Đáp án A', 'Đáp án B', 'Đáp án C', 'Đáp án D'],
          correctIndex: Number(data.correctIndex || 0),
          explanation: String(data.explanation || ''),
        },
      };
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
      const mode = data.mode === 'replace' ? 'replace' : 'expand';
      // Parse Moodle XML <question type="multichoice"> blocks
      const matches = [...xml.matchAll(/<question[^>]*type=["']([^"']+)["'][^>]*>([\s\S]*?)<\/question>/gi)];
      const imported: LibraryQuestion[] = [];
      let skipped = 0;
      for (const m of matches) {
        const qtype = m[1];
        const block = m[2];
        if (qtype === 'category') continue;
        if (block.includes('fraction="-')) {
          skipped++;
          continue; // MOOC does not support negative grading
        }
        const nameMatch = block.match(/<name>\s*<text>([\s\S]*?)<\/text>\s*<\/name>/i);
        const textMatch = block.match(/<questiontext[^>]*>\s*<text>([\s\S]*?)<\/text>/i);
        const answers = [...block.matchAll(/<answer[^>]*fraction=["']([^"']+)["'][^>]*>\s*<text>([\s\S]*?)<\/text>/gi)];
        if (!textMatch || !answers.length) {
          skipped++;
          continue;
        }
        const strip = (s: string) => s.replace(/<!\[CDATA\[|\]\]>/g, '').replace(/<[^>]+>/g, '').trim();
        const choices = answers.map((a) => strip(a[2]));
        const correctIndex = Math.max(0, answers.findIndex((a) => Number(a[1]) > 0));
        imported.push({
          id: 'lq-' + randomUUID().slice(0, 8),
          title: nameMatch ? strip(nameMatch[1]) : 'Câu hỏi Moodle',
          tags: ['moodle-import'],
          type: 'problem',
          updatedAt: new Date().toISOString(),
          problem: {
            kind: 'multiple_choice',
            locationId: 'lib-q-' + randomUUID().slice(0, 8),
            weight: 1,
            maxAttempts: null,
            showAnswer: 'always',
            promptHtml: strip(textMatch[1]),
            choices,
            correctIndex,
            explanation: 'Đã chuyển đổi từ Moodle XML.',
          },
        });
      }
      if (mode === 'replace') lib.questions = imported;
      else lib.questions.push(...imported);
      return { library: saveLibrary(lib), importedCount: imported.length, skippedCount: skipped };
    }

    throw new AppError('Thao tác Library chưa được hỗ trợ.');
  });
}
