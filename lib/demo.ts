import type { Lesson } from './types';

export const demo: Lesson = {
  id: 'trung-binh-trung-vi',
  title: 'Trung bình và trung vị',
  description: 'Dùng số trang sách đã đọc để tìm hiểu hai cách mô tả một nhóm số liệu.',
  video: { kind: 'mp4', src: '/lessons/trung-binh-trung-vi.mp4' },
  duration: 80,
  published: true,
  updatedAt: '2026-12-01T00:00:00.000Z',
  revision: 1,
  slides: [],
  segments: [
    {
      start: 0,
      end: 8,
      text: 'Năm bạn lần lượt đọc 2, 4, 6, 8 và 10 trang sách. Làm sao để mô tả cả nhóm bằng một con số?',
    },
    {
      start: 8,
      end: 16,
      text: 'Số trung bình bằng tổng các giá trị chia cho số giá trị. Tổng số trang là 30. Chia cho 5 bạn, ta được 6 trang.',
    },
    {
      start: 16,
      end: 24,
      text: 'Hãy tưởng tượng chia đều số trang cho cả nhóm. Mỗi người nhận 6 trang, dù ban đầu mỗi người đọc một số trang khác nhau.',
    },
    {
      start: 24,
      end: 32,
      text: 'Cũng năm bạn ấy, nhưng danh sách được ghi theo thứ tự 10, 2, 8, 4, 6. Ta muốn tìm trung vị.',
    },
    { start: 32, end: 40, text: 'Trước tiên, hãy sắp xếp các số từ bé đến lớn: 2, 4, 6, 8, 10.' },
    {
      start: 40,
      end: 48,
      text: 'Trung vị là số đứng giữa dãy đã sắp xếp. Có năm số nên ta lấy số thứ ba, tức là 6 trang.',
    },
    { start: 48, end: 56, text: 'Nếu một bạn đọc 40 trang thay vì 10, dãy mới là 2, 4, 6, 8 và 40.' },
    {
      start: 56,
      end: 64,
      text: 'Tổng tăng lên 60. Số trung bình tăng lên 12 trang, còn số ở giữa vẫn là 6 trang.',
    },
    {
      start: 64,
      end: 72,
      text: 'Một giá trị rất lớn có thể kéo trung bình lên cao. Trung vị ít bị ảnh hưởng và mô tả phù hợp hơn một bạn điển hình trong nhóm này.',
    },
    {
      start: 72,
      end: 80,
      text: 'Khi mô tả dữ liệu, hãy xem các giá trị phân bố thế nào, rồi chọn con số phù hợp với câu hỏi.',
    },
  ],
  checkpoints: [
    {
      id: 'chia-deu',
      at: 24,
      reviewStart: 8,
      title: 'Tính số trung bình',
      mode: 'teach',
      prompt:
        'Một bạn chỉ biết tổng số trang cả nhóm đã đọc. Bạn sẽ giải thích thế nào để bạn ấy tìm được số trang trung bình mỗi người?',
      note: '',
    },
    {
      id: 'sap-xep',
      at: 48,
      reviewStart: 24,
      title: 'Tìm trung vị',
      mode: 'trap',
      fallacy: 'Chọn phần tử giữa khi chưa sắp xếp dãy.',
      explanation: 'Sắp xếp thành 2, 4, 6, 8, 10 rồi lấy số thứ ba. Trung vị bằng 6 trang.',
      prompt:
        'Fein bảo: «Với dãy 10, 2, 8, 4, 6, số ở giữa là 8 nên trung vị bằng 8». Bạn tìm lỗi và sửa giúp Fein nhé?',
      note: '',
    },
    {
      id: 'dai-dien',
      at: 72,
      reviewStart: 48,
      title: 'Trung vị khi có giá trị lớn',
      mode: 'apply',
      prompt: 'Năm bạn đọc 2, 4, 6, 8 và 40 trang. Trung vị của nhóm là bao nhiêu trang?',
      choices: ['4 trang', '6 trang', '8 trang', '12 trang'],
      correctIndex: 1,
      choiceExplanations: [
        '4 trang là giá trị đứng thứ hai trong dãy đã sắp xếp, không phải vị trí chính giữa của 5 số.',
        'dãy 2, 4, 6, 8, 40 đã được sắp xếp tăng dần nên số đứng giữa (vị trí thứ ba) là 6 trang.',
        '8 trang là giá trị đứng thứ tư, chỉ bị nhầm thành trung vị khi đếm sai vị trí hoặc bỏ sót số.',
        '12 trang là số trung bình cộng (60 chia 5), bị giá trị ngoại lệ 40 kéo tăng lên chứ không phải trung vị.',
      ],
      explanation: 'Năm số đã được sắp xếp. Số thứ ba là 6 trang. Giá trị 40 làm trung bình tăng lên 12, còn trung vị vẫn bằng 6.',
      note: '',
    },
  ],
};
