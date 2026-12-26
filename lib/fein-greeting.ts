/** Fein only says it is listening while the microphone is really open. */
export const FEIN_GREETING_LISTENING =
  'Chào bạn! Fein đang nghe đây — hãy nói trực tiếp điều bạn muốn tìm hiểu nhé.';
export const FEIN_GREETING_IDLE =
  'Chào bạn! Mình là Fein — hãy chạm micro để nói hoặc nhập câu hỏi bên dưới nhé.';
export const FEIN_GREETING_MIC_BLOCKED =
  'Chào bạn! Fein chưa nghe được vì micro đang tắt — bạn hãy nhập câu hỏi bên dưới nhé.';

const greetings = new Set([FEIN_GREETING_LISTENING, FEIN_GREETING_IDLE, FEIN_GREETING_MIC_BLOCKED]);

export function feinGreeting(state: { listening: boolean; micBlocked: boolean }): string {
  if (state.listening) return FEIN_GREETING_LISTENING;
  return state.micBlocked ? FEIN_GREETING_MIC_BLOCKED : FEIN_GREETING_IDLE;
}

/** Greetings are fixed text, so the server may voice them without a signed ticket. */
export function isFeinGreeting(text: string): boolean {
  return greetings.has(text);
}
