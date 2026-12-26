import type { Checkpoint, Lesson, WhiteboardBoard } from './types';

const SEEDED_VOICE_TIMINGS: Record<
  string,
  { src: string; duration: number; stepTimings: { start: number; end: number }[]; boardEnds: number[] }
> = {
  "dsa-do-phuc-tap-big-o": {
    "src": "/lessons/dsa-do-phuc-tap-big-o-v5.mp3",
    "duration": 92.89,
    "stepTimings": [
      {
        "start": 0,
        "end": 10.867
      },
      {
        "start": 10.867,
        "end": 22.361
      },
      {
        "start": 22.361,
        "end": 32.313
      },
      {
        "start": 32.313,
        "end": 47.047
      },
      {
        "start": 47.047,
        "end": 54.335
      },
      {
        "start": 54.335,
        "end": 61.466
      },
      {
        "start": 61.466,
        "end": 68.702
      },
      {
        "start": 68.702,
        "end": 74.449
      },
      {
        "start": 74.449,
        "end": 79.778
      },
      {
        "start": 79.778,
        "end": 86.413
      },
      {
        "start": 86.413,
        "end": 92.891
      }
    ],
    "boardEnds": [
      47.047,
      68.702,
      92.891
    ]
  },
  "dsa-de-quy-co-ban": {
    "src": "/lessons/dsa-de-quy-co-ban-v5.mp3",
    "duration": 95.19,
    "stepTimings": [
      {
        "start": 0,
        "end": 9.326
      },
      {
        "start": 9.326,
        "end": 18.625
      },
      {
        "start": 18.625,
        "end": 27.768
      },
      {
        "start": 27.768,
        "end": 35.579
      },
      {
        "start": 35.579,
        "end": 42.762
      },
      {
        "start": 42.762,
        "end": 51.017
      },
      {
        "start": 51.017,
        "end": 59.481
      },
      {
        "start": 59.481,
        "end": 71.445
      },
      {
        "start": 71.445,
        "end": 81.92
      },
      {
        "start": 81.92,
        "end": 95.19
      }
    ],
    "boardEnds": [
      35.579,
      59.481,
      95.19
    ]
  },
  "dsa-cay-nhi-phan": {
    "src": "/lessons/dsa-cay-nhi-phan-v5.mp3",
    "duration": 68.78,
    "stepTimings": [
      {
        "start": 0,
        "end": 10.71
      },
      {
        "start": 10.71,
        "end": 22.152
      },
      {
        "start": 22.152,
        "end": 32.601
      },
      {
        "start": 32.601,
        "end": 40.751
      },
      {
        "start": 40.751,
        "end": 45.531
      },
      {
        "start": 45.531,
        "end": 52.715
      },
      {
        "start": 52.715,
        "end": 59.742
      },
      {
        "start": 59.742,
        "end": 68.78
      }
    ],
    "boardEnds": [
      32.601,
      52.715,
      68.78
    ]
  },
  "dsa-quy-hoach-dong": {
    "src": "/lessons/dsa-quy-hoach-dong-v5.mp3",
    "duration": 83.15,
    "stepTimings": [
      {
        "start": 0,
        "end": 10.24
      },
      {
        "start": 10.24,
        "end": 20.193
      },
      {
        "start": 20.193,
        "end": 28.447
      },
      {
        "start": 28.447,
        "end": 38.818
      },
      {
        "start": 38.818,
        "end": 49.032
      },
      {
        "start": 49.032,
        "end": 56.581
      },
      {
        "start": 56.581,
        "end": 65.62
      },
      {
        "start": 65.62,
        "end": 74.344
      },
      {
        "start": 74.344,
        "end": 83.148
      }
    ],
    "boardEnds": [
      38.818,
      65.62,
      83.148
    ]
  }
};

function buildSeededWhiteboardLesson(input: {
  id: string;
  title: string;
  chapterTitle: string;
  description: string;
  boards: WhiteboardBoard[];
  checkpoints: Array<{
    id: string;
    afterBoard: number;
    mode: Checkpoint['mode'];
    title: string;
    prompt: string;
    note: string;
    fallacy?: string;
    explanation?: string;
    choices?: string[];
    correctIndex?: number;
    choiceExplanations?: string[];
  }>;
}): Lesson {
  const voiced = SEEDED_VOICE_TIMINGS[input.id];
  const stepSeconds = 7;
  const stepTimings: { start: number; end: number }[] = voiced ? [...voiced.stepTimings] : [];
  const boardEnds: number[] = voiced ? [...voiced.boardEnds] : [];
  let cursor = 0;

  if (!voiced) {
    for (const b of input.boards) {
      for (let i = 0; i < b.steps.length; i++) {
        stepTimings.push({ start: cursor, end: cursor + stepSeconds });
        cursor += stepSeconds;
      }
      boardEnds.push(cursor);
    }
  }

  const duration = voiced ? voiced.duration : Math.max(14, cursor);
  let idx = 0;
  const segments = input.boards.flatMap((b) =>
    b.steps.map((st) => {
      const t = stepTimings[idx++];
      return { start: t.start, end: Math.min(duration, t.end), text: st.narration };
    }),
  );

  let firstStep = 0;
  const slides = input.boards.map((b, bi) => {
    const at = stepTimings[firstStep]?.start ?? 0;
    firstStep += b.steps.length;
    return {
      page: bi + 1,
      at,
      text: `${b.title}: ${b.steps.map((s) => s.action.text).filter(Boolean).join(' · ')}`,
    };
  });

  const checkpoints: Checkpoint[] = input.checkpoints.map((cp) => {
    const at = Number(Math.min(duration, boardEnds[cp.afterBoard] ?? duration).toFixed(2));
    const reviewStart = Number((cp.afterBoard > 0 ? boardEnds[cp.afterBoard - 1] : 0).toFixed(2));
    return {
      id: cp.id,
      at,
      reviewStart,
      mode: cp.mode,
      title: cp.title,
      prompt: cp.prompt,
      note: cp.note,
      ...(cp.fallacy ? { fallacy: cp.fallacy } : {}),
      ...(cp.explanation ? { explanation: cp.explanation } : {}),
      ...(cp.choices ? { choices: cp.choices } : {}),
      ...(cp.correctIndex !== undefined ? { correctIndex: cp.correctIndex } : {}),
      ...(cp.choiceExplanations ? { choiceExplanations: cp.choiceExplanations } : {}),
    };
  });

  return {
    id: input.id,
    courseId: 'course-v1:SoDiTEC+Dsa01+2025_1',
    chapterTitle: input.chapterTitle,
    title: input.title,
    description: input.description,
    duration,
    video: { kind: 'whiteboard', src: voiced ? voiced.src : `/api/media/seed-${duration}s.mp3` },
    segments,
    slides,
    checkpoints,
    whiteboard: { boards: input.boards },
    stepTimings,
    boardEnds,
    published: true,
    updatedAt: '2026-12-06T01:00:00.000Z',
    revision: 5,
  };
}

export const dsaLessons: Lesson[] = [
  // BÀI 1 (NỀN TẢNG): ĐỘ PHỨC TẠP THUẬT TOÁN BIG-O (3 BẢNG LIỀN MẠCH)
  buildSeededWhiteboardLesson({
    id: 'dsa-do-phuc-tap-big-o',
    chapterTitle: 'Chương 1: Kiến thức nền tảng Đánh giá Thuật toán',
    title: 'Bài 1: Độ phức tạp thuật toán Big-O và Đếm phép toán',
    description:
      'Bài nền tảng giúp phân biệt thời gian chạy vật lý với tốc độ tăng trưởng số phép toán Big-O: O(1), O(log n), O(n) và O(n^2).',
    boards: [
      {
        kind: 'theory',
        title: 'Bản chất Ký hiệu Big-O',
        layout: 'notes',
        steps: [
          {
            narration:
              'Thay vì đo thời gian chạy bằng mili-giây phụ thuộc vào máy tính mạnh hay yếu, ta đếm số phép toán cơ bản T(n) khi kích thước dữ liệu đầu vào n tăng lớn.',
            action: { type: 'write', text: 'Đếm số phép toán cơ bản T(n) khi n tiến ra vô cùng', style: 'heading' },
          },
          {
            narration:
              'Ký hiệu bích-ô giữ lại bậc tăng trưởng lớn nhất và bỏ qua các hằng số nhân nhỏ. Ví dụ 3n bình phương cộng 5n cộng 10 được rút gọn thành O(n^2).',
            action: { type: 'write', text: 'T(n) = 3n^2 + 5n + 10  -->  O(n^2)', style: 'formula' },
          },
          {
            narration:
              'Khi mỗi bước ta chia đôi không gian tìm kiếm, số bước chỉ tăng theo hàm lô-ga-rít cơ số hai của n, tức là độ phức tạp O(log n) cực kỳ nhanh.',
            action: { type: 'write', text: 'Chia đôi không gian mỗi bước --> O(log n)', style: 'bullet' },
          },
          {
            narration:
              'Ngược lại, hai vòng lặp lồng nhau duyệt qua toàn bộ n phần tử sẽ tốn khoảng n nhân n phép toán, tức độ phức tạp bậc hai O(n^2), còn gọi đệ quy rẽ đôi trùng lặp sẽ bùng nổ thành hàm mũ O(2^n).',
            action: { type: 'note', target: 1, text: 'Rẽ 2 nhánh trùng lặp --> O(2^n) rất chậm!' },
          },
        ],
      },
      {
        kind: 'theory',
        title: 'Thứ tự tăng trưởng các lớp độ phức tạp',
        layout: 'flow',
        steps: [
          {
            narration:
              'Nhanh nhất là O(1): truy cập trực tiếp phần tử mảng theo chỉ số mà không phụ thuộc mảng dài bao nhiêu.',
            action: { type: 'node', text: 'O(1): Hằng số (truy cập tức thì)' },
          },
          {
            narration:
              'Tiếp theo là O(log n): mỗi lần kiểm tra loại bỏ một nửa dữ liệu, như thuật toán tìm kiếm nhị phân.',
            action: { type: 'node', text: 'O(log n): Chia đôi liên tiếp' },
          },
          {
            narration:
              'Sau đó là O(n) duyệt một vòng tuyến tính, và chậm hơn nhiều là O(n^2) khi có hai vòng lặp lồng nhau.',
            action: { type: 'node', text: 'O(n) --> O(n log n) --> O(n^2)' },
          },
        ],
      },
      {
        kind: 'example',
        title: 'Ví dụ: Vòng lặp đơn vs Chia đôi trên 1 triệu phần tử',
        layout: 'compare',
        steps: [
          {
            narration: 'Cột bên trái là tìm kiếm tuần tự duyệt từng phần tử từ đầu đến cuối mảng.',
            action: { type: 'left', text: 'Duyệt tuần tự O(n)' },
          },
          {
            narration: 'Cột bên phải là chặt nhị phân loại bỏ một nửa mảng ở mỗi lần so sánh.',
            action: { type: 'right', text: 'Chia đôi O(log n)' },
          },
          {
            narration: 'Với một triệu phần tử, duyệt tuần tự mất tới một triệu bước trong trường hợp xấu nhất.',
            action: { type: 'left', text: 'n = 1.000.000 --> 1.000.000 bước' },
          },
          {
            narration: 'Trong khi chia đôi liên tiếp một triệu phần tử chỉ tốn tối đa khoảng hai mươi bước so sánh!',
            action: { type: 'right', text: 'n = 1.000.000 --> ~20 bước!' },
          },
        ],
      },
    ],
    checkpoints: [
      {
        id: 'bigo-cp-1',
        afterBoard: 1,
        mode: 'teach',
        title: 'Ý nghĩa thực sự của Big-O',
        prompt: 'Vì sao khi đánh giá thuật toán ta dùng ký hiệu Big-O theo kích thước n thay vì bấm đồng hồ đo số giây chạy trên máy?',
        note: 'Nêu được tính độc lập phần cứng và tốc độ tăng trưởng khi n lớn.',
      },
      {
        id: 'bigo-cp-2',
        afterBoard: 2,
        mode: 'apply',
        title: 'So sánh O(n) và O(log n)',
        prompt: 'Nếu mỗi bước thuật toán đều loại bỏ được một nửa số phần tử còn lại, độ phức tạp thời gian theo n là bao nhiêu?',
        note: 'Chọn O(log n).',
        choices: ['O(1)', 'O(log n)', 'O(n)', 'O(n^2)'],
        correctIndex: 1,
        choiceExplanations: [
          '$O(1)$ là thời gian hằng số (số bước không đổi theo $n$), trong khi chia đôi vẫn cần số bước tăng dần theo $\\log_2 n$.',
          'mỗi bước giảm kích thước bài toán đi một nửa nên số bước đến khi còn 1 phần tử đúng bằng $\\log_2 n$, tức $O(\\log n)$.',
          '$O(n)$ xảy ra khi mỗi bước chỉ loại bỏ được 1 phần tử cố định (duyệt tuyến tính), chậm hơn rất nhiều so với chia đôi.',
          '$O(n^2)$ thường đến từ hai vòng lặp lồng nhau duyệt qua mọi cặp phần tử, hoàn toàn không phải chia đôi.',
        ],
        explanation: 'Chia đôi liên tiếp kích thước n xuống còn 1 mất log2(n) bước nên độ phức tạp là O(log n).',
      },
    ],
  }),

  // BÀI 2 (NỀN TẢNG): ĐỆ QUY & ĐIỀU KIỆN DỪNG TRÊN NGĂN XẾP (3 BẢNG LIỀN MẠCH)
  buildSeededWhiteboardLesson({
    id: 'dsa-de-quy-co-ban',
    chapterTitle: 'Chương 1: Kiến thức nền tảng Đánh giá Thuật toán',
    title: 'Bài 2: Đệ quy, Điều kiện cơ sở (Base Case) và Cây lời gọi',
    description:
      'Nền tảng cốt lõi về hàm tự gọi lại chính nó trên bài toán con nhỏ hơn, điều kiện dừng chống tràn ngăn xếp và sự trùng lặp bài toán con.',
    boards: [
      {
        kind: 'theory',
        title: 'Hai thành phần bắt buộc của Đệ quy',
        layout: 'flow',
        steps: [
          {
            narration:
              'Một hàm đệ quy hợp lệ luôn bắt đầu bằng việc kiểm tra điều kiện cơ sở, tức bài toán nhỏ nhất biết ngay kết quả để dừng lại.',
            action: { type: 'node', text: '1. Kiểm tra Điều kiện dừng (Base Case)' },
          },
          {
            narration:
              'Nếu chưa chạm điều kiện dừng, hàm thu nhỏ kích thước đầu vào, chẳng hạn từ n giảm xuống n trừ 1 hoặc chia đôi n trên 2.',
            action: { type: 'node', text: '2. Thu nhỏ bài toán (n -> n-1)' },
          },
          {
            narration:
              'Mỗi lời gọi chưa xong được đẩy vào ngăn xếp bộ nhớ Call Stack; nếu thiếu điều kiện dừng sẽ gây lỗi tràn ngăn xếp Stack Overflow.',
            action: { type: 'node', text: '3. Lưu khung gọi vào Call Stack' },
          },
          {
            narration:
              'Khi chạm điều kiện cơ sở, kết quả được trả ngược từ đáy lên đỉnh để ghép thành lời giải bài toán lớn.',
            action: { type: 'node', text: '4. Trả ngược kết quả (Unwind)' },
          },
        ],
      },
      {
        kind: 'example',
        title: 'Ví dụ 1: Minh hoạ Giai thừa fact(3) trên Call Stack',
        layout: 'notes',
        steps: [
          {
            narration:
              'Xét hàm giai thừa fact(n) bằng n nhân fact(n trừ 1) với điều kiện cơ sở fact(0) bằng 1.',
            action: { type: 'write', text: 'fact(n) = n * fact(n - 1), dừng khi n == 0', style: 'formula' },
          },
          {
            narration:
              'Quá trình đi xuống đẩy lần lượt fact(3), fact(2), fact(1) vào ngăn xếp cho tới khi chạm fact(0) trả về 1.',
            action: { type: 'write', text: 'Đẩy vào Stack: fact(3) -> fact(2) -> fact(1) -> fact(0)=1', style: 'bullet' },
          },
          {
            narration:
              'Quá trình trả ngược nhân lần lượt 1 nhân 1, 2 nhân 1, rồi 3 nhân 2 để thu được kết quả cuối cùng bằng 6.',
            action: { type: 'write', text: 'Trả ngược: 1 -> 2 -> 6 (Hoàn tất an toàn ✓)', style: 'result' },
          },
        ],
      },
      {
        kind: 'example',
        title: 'Ví dụ 2: Cây lời gọi Fibonacci thuần đệ quy bị tính trùng O(2^n)',
        layout: 'notes',
        steps: [
          {
            narration:
              'Xét hàm tính số Phi-bô-na-xi thứ n bằng công thức F(n) bằng F(n-1) cộng F(n-2) với điều kiện dừng F(0)=0 và F(1)=1.',
            action: { type: 'write', text: 'F(n) = F(n-1) + F(n-2), dừng khi n <= 1', style: 'formula' },
          },
          {
            narration:
              'Khi tính F(5), máy phải gọi F(4) và F(3). Trong nhánh F(4) lại gọi lại F(3) một lần nữa, còn F(2) bị tính lặp lại tới ba lần!',
            action: { type: 'write', text: 'F(5) gọi trùng F(3) hai lần, F(2) ba lần!', style: 'bullet' },
          },
          {
            narration:
              'Sự lặp lại các bài toán con giống hệt nhau này làm số lời gọi phình gấp đôi ở mỗi tầng, đẩy độ phức tạp lên hàm mũ O(2^n). Đây chính là lý do ta sẽ cần Quy hoạch động ở bài sau!',
            action: { type: 'circle', target: 1 },
          },
        ],
      },
    ],
    checkpoints: [
      {
        id: 'rec-cp-1',
        afterBoard: 1,
        mode: 'trap',
        title: 'Bẫy thiếu điều kiện dừng đệ quy',
        prompt: 'Fein viết hàm đệ quy fact(n) = n * fact(n - 1) mà không có câu lệnh if kiểm tra n == 0. Chuyện gì sẽ xảy ra khi chạy fact(5)?',
        note: 'Chỉ ra hàm gọi vô tận âm mãi dẫn tới tràn bộ nhớ Call Stack.',
        fallacy: 'Thiếu điều kiện cơ sở (Base Case) làm đệ quy không bao giờ dừng.',
        explanation: 'Không có điểm dừng tại n == 0 nên fact(0) gọi tiếp fact(-1), fact(-2)... cho tới khi tràn ngăn xếp (Stack Overflow).',
      },
      {
        id: 'rec-cp-2',
        afterBoard: 2,
        mode: 'teach',
        title: 'Vì sao đệ quy Fibonacci thuần lại chậm?',
        prompt: 'Hãy giải thích bằng lời của bạn vì sao cách viết đệ quy F(n) = F(n-1) + F(n-2) lại chậm khủng khiếp khi n lớn?',
        note: 'Giải thích hiện tượng tính đi tính lại cùng một bài toán con làm bùng nổ O(2^n).',
      },
    ],
  }),

  // BÀI 3 (NÂNG CAO - 3 BẢNG LIỀN MẠCH): CÂY TÌM KIẾM NHỊ PHÂN BST
  buildSeededWhiteboardLesson({
    id: 'dsa-cay-nhi-phan',
    chapterTitle: 'Chương 2: Cấu trúc dữ liệu & Thuật toán Nâng cao',
    title: 'Bài 3: Cây tìm kiếm nhị phân (BST) và Tìm kiếm Đệ quy',
    description:
      'Cấu trúc cây nhị phân có thứ tự trái nhỏ - phải lớn, thuật toán tìm kiếm đệ quy trên cây và phân tích độ phức tạp theo chiều cao cây.',
    boards: [
      {
        kind: 'theory',
        title: 'Bất biến thứ tự trên Cây Tìm kiếm Nhị phân (BST)',
        layout: 'notes',
        steps: [
          {
            narration:
              'Tại mọi nút gốc mang khoá K trên cây tìm kiếm nhị phân, toàn bộ các nút thuộc cây con bên trái đều nhỏ hơn K, và toàn bộ cây con bên phải đều lớn hơn K.',
            action: { type: 'write', text: 'Mọi khoá Trái < Khoá Nút Gốc K < Mọi khoá Phải', style: 'formula' },
          },
          {
            narration:
              'Nhờ tính chất này, thao tác tìm kiếm một giá trị X là một hàm đệ quy rất gọn: nếu nút hiện tại rỗng hoặc bằng X thì dừng ngay (điều kiện cơ sở của đệ quy).',
            action: { type: 'write', text: 'Điều kiện dừng: node == null hoặc node.key == X', style: 'bullet' },
          },
          {
            narration:
              'Nếu X nhỏ hơn khoá nút hiện tại ta chỉ gọi đệ quy xuống nhánh trái; nếu lớn hơn ta gọi đệ quy xuống nhánh phải — bỏ qua nguyên nửa cây còn lại!',
            action: { type: 'write', text: 'X < key --> gọi trái | X > key --> gọi phải', style: 'bullet' },
          },
        ],
      },
      {
        kind: 'example',
        title: 'Ví dụ: Tìm khoá X = 6 trên cây gốc 8',
        layout: 'flow',
        steps: [
          {
            narration:
              'Xuất phát tại nút gốc 8: vì 6 nhỏ hơn 8 nên ta rẽ sang cây con bên trái tới nút 3, loại bỏ toàn bộ nhánh phải.',
            action: { type: 'node', text: 'Gốc 8: 6 < 8 --> Rẽ trái sang 3' },
          },
          {
            narration:
              'Tại nút 3: vì 6 lớn hơn 3 nên ta rẽ sang nhánh phải tới nút 6.',
            action: { type: 'node', text: 'Nút 3: 6 > 3 --> Rẽ phải sang 6' },
          },
          {
            narration:
              'Tại nút 6: khoá bằng đúng X nên chạm điều kiện cơ sở và trả về kết quả chỉ sau 3 phép so sánh!',
            action: { type: 'node', text: 'Nút 6 == X --> Tìm thấy sau 3 bước!' },
          },
        ],
      },
      {
        kind: 'summary',
        title: 'So sánh Cây cân bằng O(log n) và Cây suy biến O(n)',
        layout: 'compare',
        steps: [
          {
            narration:
              'Khi cây cân bằng, chiều cao cây xấp xỉ log2(n) nên tìm kiếm cực nhanh với độ phức tạp O(log n).',
            action: { type: 'left', text: 'Cây cân bằng: cao log2(n) --> O(log n)' },
          },
          {
            narration:
              'Nhưng nếu chèn dãy tăng dần 1, 2, 3, 4 làm cây lệch hẳn thành danh sách thẳng, chiều cao bằng n nên xấu nhất vọt lên O(n)!',
            action: { type: 'right', text: 'Chèn tăng dần: lệch thẳng --> O(n)' },
          },
        ],
      },
    ],
    checkpoints: [
      {
        id: 'bst-cp-1',
        afterBoard: 1,
        mode: 'teach',
        title: 'Độ phức tạp & Điều kiện dừng tìm kiếm trên BST',
        prompt: 'Khi viết hàm đệ quy tìm kiếm khoá X trên Cây tìm kiếm nhị phân BST, hai điều kiện dừng cơ sở là gì và vì sao khi cây bị lệch hẳn về một phía thì độ phức tạp không còn là O(log n) nữa?',
        note: 'Nêu được 2 điều kiện dừng (gặp null hoặc thấy X) và khi cây suy biến thành danh sách thẳng chiều cao bằng n nên tốn O(n).',
      },
    ],
  }),

  // BÀI 4 (NÂNG CAO - 3 BẢNG LIỀN MẠCH): QUY HOẠCH ĐỘNG (DYNAMIC PROGRAMMING)
  buildSeededWhiteboardLesson({
    id: 'dsa-quy-hoach-dong',
    chapterTitle: 'Chương 2: Cấu trúc dữ liệu & Thuật toán Nâng cao',
    title: 'Bài 4: Quy hoạch động – Ghi nhớ kết quả (Memoization)',
    description:
      'Cách khử triệt để sự tính lặp bài toán con trong đệ quy bằng bảng nhớ dp[], hạ độ phức tạp từ O(2^n) xuống O(n).',
    boards: [
      {
        kind: 'theory',
        title: 'Từ Đệ quy Trùng lặp O(2^n) sang Quy hoạch động O(n)',
        layout: 'flow',
        steps: [
          {
            narration:
              'Quy hoạch động áp dụng khi bài toán vừa chia nhỏ được bằng đệ quy (cấu trúc con tối ưu), vừa có các bài toán con gối nhau bị gọi lặp đi lặp lại.',
            action: { type: 'node', text: 'Bài toán con gối nhau (Overlapping)' },
          },
          {
            narration:
              'Trước khi gọi đệ quy tính dp[n], ta tra bảng nhớ xem dp[n] đã từng được tính chưa; nếu có rồi thì trả về ngay trong thời gian hằng số O(1)!',
            action: { type: 'node', text: 'Tra bảng nhớ dp[n] --> Có sẵn: trả ngay O(1)' },
          },
          {
            narration:
              'Nếu chưa có, ta mới tính một lần duy nhất từ các bài toán con rồi ghi lưu kết quả vào dp[n] để các nhánh sau dùng lại.',
            action: { type: 'node', text: 'Chưa có --> Tính 1 lần & Lưu vào dp[n]' },
          },
          {
            narration:
              'Nhờ mỗi trạng thái từ 0 đến n chỉ tính đúng một lần, độ phức tạp thời gian giảm ngoạn mục từ hàm mũ O(2^n) xuống tuyến tính O(n)!',
            action: { type: 'node', text: 'Độ phức tạp giảm: O(2^n) --> O(n)!' },
          },
        ],
      },
      {
        kind: 'example',
        title: 'Ví dụ: Tính Fibonacci F(6) bằng Bảng nhớ dp[]',
        layout: 'notes',
        steps: [
          {
            narration:
              'Ta khởi tạo mảng dp gồm n cộng 1 ô mang giá trị âm 1 để đánh dấu chưa tính, và gán điều kiện cơ sở dp[0]=0, dp[1]=1.',
            action: { type: 'write', text: 'Khởi tạo dp[0]=0, dp[1]=1; các ô còn lại = -1', style: 'heading' },
          },
          {
            narration:
              'Khi nhánh trái tính xong dp[2]=1, dp[3]=2, dp[4]=3, tất cả đều được lưu ngay vào bảng dp.',
            action: { type: 'write', text: 'Nhánh trái lưu sẵn: dp[2]=1, dp[3]=2, dp[4]=3', style: 'bullet' },
          },
          {
            narration:
              'Khi nhánh phải cần lại F(4) và F(3), hàm đọc thẳng từ bảng dp ra kết quả tức thì mà không phải đệ quy xuống dưới nữa!',
            action: { type: 'write', text: 'Nhánh phải tra dp[4]=3 trong O(1) --> F(6) = 8 ✓', style: 'result' },
          },
        ],
      },
      {
        kind: 'summary',
        title: 'Hai cách cài đặt Quy hoạch động: Top-Down vs Bottom-Up',
        layout: 'compare',
        steps: [
          {
            narration:
              'Cách từ trên xuống (Memoization) giữ nguyên hàm đệ quy tự nhiên kèm mảng nhớ dp[], luôn phải viết điều kiện cơ sở ở đầu hàm.',
            action: { type: 'left', text: 'Top-Down: Đệ quy + Bảng nhớ dp[]' },
          },
          {
            narration:
              'Cách từ dưới lên (Tabulation) dùng vòng lặp tính tuần tự từ dp[0], dp[1] lên tới dp[n], không tốn bộ nhớ ngăn xếp đệ quy.',
            action: { type: 'right', text: 'Bottom-Up: Vòng lặp từ dp[0] -> dp[n]' },
          },
        ],
      },
    ],
    checkpoints: [
      {
        id: 'dp-cp-1',
        afterBoard: 1,
        mode: 'teach',
        title: 'Bản chất bảng nhớ trong Quy hoạch động',
        prompt: 'Nhờ đâu kỹ thuật ghi nhớ (Memoization) biến hàm đệ quy từ độ phức tạp O(2^n) xuống chỉ còn O(n)? Chuyện gì xảy ra nếu ta quên viết điều kiện cơ sở ban đầu?',
        note: 'Giải thích mỗi trạng thái con chỉ giải 1 lần thay vì rẽ nhánh lặp lại, và thiếu điều kiện dừng vẫn làm đệ quy gọi vô hạn.',
      },
      {
        id: 'dp-cp-2',
        afterBoard: 2,
        mode: 'apply',
        title: 'So sánh Top-Down và Bottom-Up',
        prompt: 'Ưu điểm nổi bật của cách cài đặt Quy hoạch động từ dưới lên (Bottom-Up bằng vòng lặp) so với đệ quy có nhớ là gì?',
        note: 'Không tốn ngăn xếp Call Stack.',
        choices: [
          'Không cần bất kỳ điều kiện khởi tạo ban đầu nào',
          'Không tốn bộ nhớ ngăn xếp lời gọi đệ quy (Call Stack)',
          'Luôn giảm độ phức tạp xuống O(1) với mọi bài toán',
          'Không cần lưu các kết quả trung gian trước đó',
        ],
        correctIndex: 1,
        choiceExplanations: [
          'Bottom-Up vẫn bắt buộc phải khởi tạo các bài toán cơ sở (base cases) trong bảng DP trước khi chạy vòng lặp.',
          'vì Bottom-Up dùng vòng lặp điền bảng tuần tự thay cho lời gọi đệ quy nên loại bỏ hoàn toàn chi phí bộ nhớ Call Stack và rủi ro Stack Overflow.',
          'độ phức tạp thời gian thường vẫn giữ nguyên theo số trạng thái và chuyển trạng thái (chỉ giảm hằng số gọi hàm), không tự biến thành $O(1)$.',
          'bản chất của Quy hoạch động chính là lưu lại kết quả bài toán con trung gian để tái sử dụng; không lưu sẽ quay lại vét cạn lũy thừa.',
        ],
        explanation: 'Bottom-Up dùng vòng lặp điền bảng tuần tự từ nhỏ đến lớn nên tránh hoàn toàn chi phí đẩy hàm vào Call Stack.',
      },
    ],
  }),
];
