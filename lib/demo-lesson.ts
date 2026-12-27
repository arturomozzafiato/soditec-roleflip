import type { WhiteboardScript } from './types';

/** The open sample lesson. Its replies are written in advance: it needs no account, microphone or AI. */
export const demoBoard: WhiteboardScript = {
  boards: [
    {
      kind: 'theory',
      title: 'Trung bình và trung vị',
      layout: 'notes',
      steps: [
        {
          narration: 'Năm bạn làm cùng một bài tập. Thời gian của họ, xếp từ ít đến nhiều, là 2, 4, 6, 28 và 100 phút.',
          action: { type: 'write', text: 'Thời gian làm bài (phút): 2, 4, 6, 28, 100', style: 'plain' },
        },
        {
          narration: 'Trung bình: cộng cả năm số được 140, chia cho 5 thì bằng 28.',
          action: { type: 'write', text: 'Trung bình = 140 : 5 = 28', style: 'formula' },
        },
        {
          narration: 'Trung vị thì khác: đó là số đứng giữa, sau khi đã xếp dãy số theo thứ tự.',
          action: { type: 'write', text: 'Trung vị = số đứng giữa dãy đã sắp xếp', style: 'bullet' },
        },
        {
          narration: 'Bạn mất tới 100 phút kéo trung bình lên cao, nhưng không làm trung vị thay đổi.',
          action: { type: 'write', text: 'Một số quá lớn kéo trung bình lên, trung vị thì không', style: 'bullet' },
        },
      ],
    },
  ],
};

export const demoTimings = [
  { start: 0, end: 7.5 },
  { start: 7.5, end: 14 },
  { start: 14, end: 21 },
  { start: 21, end: 28 },
];
export const demoSeconds = 28;

/** The line Fein circles when the learner's answer misses the idea. */
export const demoKeyLine = 'Trung vị = số đứng giữa';

export const demoQuestion =
  'Mình tính được trung bình là 28, nên mình nghĩ trung vị cũng là 28. Bạn giải thích giúp mình xem đúng chưa?';

export const demoModelAnswer =
  'Chưa đúng. Trung vị là số đứng giữa dãy đã sắp xếp, nên ở đây là 6. Còn 28 là trung bình.';

export type DemoReply = {
  understood: boolean;
  text: string;
  /** Fein also circles the line on the board that holds the idea. */
  mark: boolean;
};

/** Picks one of Fein's prepared replies by the ideas that the answer names. */
export function demoReply(answer: string): DemoReply {
  const words = answer
    .normalize('NFC')
    .toLowerCase()
    .replace(/(?<!\p{L})sáu(?!\p{L})/gu, '6')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/đ/g, 'd');
  const refused =
    /(khong phai|chu khong)( la)? 6(?!\d)/.test(words) || /(?<![\d.,])6 (khong|chua) (phai|dung|nam|o)\b/.test(words);
  const saysSix = !refused && /(?<![\d.,])6(?!\d|[.,]\d)/.test(words);
  const saysMiddle = /\bgiua\b|\b(thu|vi tri) (3|ba)\b/.test(words);
  const saysMean = /trung binh|chia (cho )?5|\b140\b/.test(words);
  const saysMedianIs28 =
    (/trung vi (cung )?(la |bang |= ?)?28/.test(words) && !/khong|chua|sai|nham/.test(words)) ||
    /(?<!khong phai |chua chac |chu khong )28 (moi |chinh |cung |van )?(la|bang) trung vi(?! (la )?(sai|nham|khong))/.test(words);

  if (saysMedianIs28)
    return {
      understood: false,
      mark: true,
      text: 'Mình cũng tưởng là 28, nhưng đọc lại bảng thì thấy chưa ổn. Bạn xem dòng mình vừa khoanh rồi nói lại giúp mình nhé.',
    };
  if (saysSix && saysMiddle)
    return {
      understood: true,
      mark: false,
      text: 'À, mình hiểu rồi! Trung vị là 6, vì 6 đứng giữa dãy đã sắp xếp. Còn 28 là trung bình.',
    };
  if (saysSix)
    return {
      understood: false,
      mark: false,
      text: 'Đúng là 6 rồi. Nhưng vì sao là 6 mà không phải 28? Bạn nói cho mình cách tìm nhé.',
    };
  if (saysMiddle)
    return {
      understood: false,
      mark: false,
      text: 'À, phải lấy số đứng giữa. Vậy trong dãy 2, 4, 6, 28, 100 thì đó là số nào?',
    };
  if (saysMean)
    return {
      understood: false,
      mark: true,
      text: 'Vậy 28 là trung bình. Thế còn trung vị thì tìm thế nào? Mình vừa khoanh một dòng trên bảng.',
    };
  return {
    understood: false,
    mark: true,
    text: 'Mình chưa hiểu ý này. Bạn xem dòng mình vừa khoanh trên bảng rồi thử nói lại nhé.',
  };
}
