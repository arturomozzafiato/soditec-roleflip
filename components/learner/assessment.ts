import type { Evaluation } from '@/lib/types';

const sources: Record<Evaluation['engine'], string> = {
  local: 'Quy tắc đối chiếu lời giảng',
  gemini: 'Gemini',
  ollama: 'Mô hình chạy tại lớp (Ollama)',
};

export function assessmentSource(result: Evaluation) {
  return result.unmarked ? 'Chưa chấm tự động' : sources[result.engine];
}
