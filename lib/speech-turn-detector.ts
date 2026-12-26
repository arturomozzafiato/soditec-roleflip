/**
 * Clause-Aware Vietnamese + Bilingual Speech Turn Detector
 * Combines:
 *   1. Checking ONLY whether the LAST active speech segment (`results[results.length - 1].isFinal`) finalized.
 *   2. Fast O(1) lookup against `HESITATION_AND_DANGLING_SET` (~3,800–4,300+ Vietnamese/STEM fillers & dangling phrases).
 *   3. Optional real-time WebAudio prosody contour (pitch F0 + energy drop) so falling intonation stays at 380ms
 *      while monotone hesitation hums ("ờờờ...", "ừmmm...") or flat/rising pitch automatically extend the wait.
 */

import {
  hasDanglingHesitationTail,
  isCompleteShortAnswer,
} from './speech-hesitation-lexicon';

const DANGLING_VI_TAIL_RE =
  /(?:^|\s)(?:và|nhưng|nhưng mà|mà|thì|là|về|của|trong|với|cho|để|khi|nếu|vì|do|bởi|bởi vì|tại vì|cho nên|vậy nên|do đó|nên là|rằng|như|như là|ví dụ|ví dụ như|chẳng hạn|nghĩa là|tức là|ý là|kiểu là|hoặc|hay|hay là|còn|ở|tại|từ|theo|bằng|cộng|trừ|nhân|chia|mũ|căn|ờ|ờm|à|ừ|ừm|âm|ơ|ư|ơ kìa|kiểu|kiểu như|đợi chút|đợi xíu|chờ chút|chờ xíu|để em xem|để mình xem|em nghĩ là|mình nghĩ là|theo em thì|cái|con|phần|bài|câu|chữ|số|hàm|ma trận|phương trình|hệ|tập|đạo hàm của|tích phân của|giới hạn của|ma trận của|định thức của|muốn|hỏi|biết|xem|thử|giúp|ơi)$/i;

export function isIncompleteVietnameseUtterance(rawText: string): boolean {
  const clean = rawText.replace(/\s+/g, ' ').trim();
  if (!clean) return true;
  if (/[.!?…]$/.test(clean) && clean.split(/\s+/).length >= 3) {
    const withoutPunct = clean.replace(/[.!?…]+$/, '').trim();
    if (DANGLING_VI_TAIL_RE.test(withoutPunct) || hasDanglingHesitationTail(withoutPunct)) {
      return true;
    }
    return false;
  }
  const stripped = clean.replace(/[,;:.!?…]+$/, '').trim();
  if (!stripped) return true;
  if (isCompleteShortAnswer(stripped)) return false;
  if (DANGLING_VI_TAIL_RE.test(stripped)) return true;
  if (hasDanglingHesitationTail(stripped)) return true;
  return false;
}

/**
 * Computes the optimal silence wait window (in ms) after receiving a `SpeechRecognition` `onresult` event.
 * - `lastSegmentIsFinal === false`: wait `1650ms` (or `2100ms` if incomplete).
 * - `lastSegmentIsFinal === true`: if semantically complete, submit cleanly after `380ms`;
 *   if incomplete / hesitating, extend to `1450ms`.
 */
export function computeSpeechEndWaitMs(transcript: string, lastSegmentIsFinal: boolean): number {
  const clean = transcript.replace(/\s+/g, ' ').trim();
  if (!clean) return 1800;
  const incomplete = isIncompleteVietnameseUtterance(clean);
  if (!lastSegmentIsFinal) {
    return incomplete ? 2100 : 1650;
  }
  return incomplete ? 1450 : 380;
}
