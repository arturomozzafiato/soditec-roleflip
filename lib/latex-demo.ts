import type { Lesson } from './types';

export const latexDemo: Lesson = {
  id: 'latex-1-gioi-thieu',
  title: 'LaTeX 1: Giới thiệu LaTeX và cấu trúc tài liệu',
  description:
    'Bài giảng thực tế từ khoá Chinh phục LaTeX (SoDiTEC · hocbk.daotao.ai): phân biệt Preamble, Document Environment và lệnh \\documentclass.',
  video: { kind: 'mp4', src: '/lessons/soditec-latex-1-1.mp4' },
  duration: 443,
  published: true,
  updatedAt: '2026-12-03T00:00:00.000Z',
  revision: 1,
  slides: [
    {
      page: 1,
      at: 32,
      text: 'LaTeX là hệ thống soạn thảo và định dạng văn bản khoa học theo hướng lập trình văn bản, tách biệt nội dung và trình bày.',
    },
    {
      page: 2,
      at: 194,
      text: 'Cấu trúc file .tex gồm 2 phần: Preamble (khai báo \\documentclass, \\usepackage, thiết lập chung) và Document Environment (\\begin{document} ... \\end{document}).',
    },
    {
      page: 3,
      at: 240,
      text: 'Cú pháp khai báo lớp tài liệu: \\documentclass[thiết lập]{loại tài liệu}, ví dụ \\documentclass[12pt,a4paper]{article}.',
    },
  ],
  segments: [
    { start: 0.5, end: 7.5, text: 'Chào mừng tất cả các bạn đã đến với hệ thống video học liệu về LaTeX của CLB SV Chuyển đổi số Bách Khoa (SoDiTEC).' },
    { start: 7.5, end: 19.38, text: 'Hệ thống video chia sẻ phương pháp học LaTeX cơ bản và cách tra cứu tài liệu trên Internet.' },
    { start: 19.38, end: 31.8, text: 'Bài đầu tiên gồm 3 phần: Giới thiệu về LaTeX, trình soạn thảo LaTeX và cấu trúc của một file LaTeX cơ bản.' },
    { start: 31.8, end: 44.52, text: 'LaTeX là một ngôn ngữ định dạng văn bản giống Word hay PowerPoint ở chỗ cho ra văn bản theo mong muốn.' },
    { start: 44.52, end: 62.04, text: 'Với Word, bạn dùng công cụ đồ hoạ để định dạng; còn với LaTeX, bạn lập trình văn bản: bên trái là code, bên phải là đầu ra PDF.' },
    { start: 62.04, end: 88.8, text: 'LaTeX nổi bật nhờ văn bản thống nhất khoảng cách, kích cỡ, tự động đánh số chương, tiêu đề và phương trình.' },
    { start: 88.8, end: 122.1, text: 'Ngoài ra LaTeX quản lý trích dẫn tài liệu tham khảo chuyên nghiệp và trình bày công thức toán học, biểu đồ sắc nét.' },
    { start: 122.1, end: 154.2, text: 'Có hai cách soạn thảo: trình offline (dùng khi không có Internet nhưng cần cài gói lệnh) và trình online.' },
    { start: 154.2, end: 181.5, text: 'Trình soạn thảo online miễn phí, lưu trữ đám mây nhưng cần kết nối Internet liên tục.' },
    { start: 181.5, end: 193.7, text: 'Giao diện trình soạn thảo LaTeX có hai khung: một bên gõ mã lệnh và một bên xem kết quả biên dịch.' },
    { start: 193.7, end: 214.7, text: 'Một bài LaTeX có hai phần: phần đầu là Preamble để thiết lập thông số cơ bản và khai báo package.' },
    { start: 214.7, end: 228.36, text: 'Phần thứ hai là Document Environment, bắt đầu từ \\begin{document} đến \\end{document}, nơi soạn thảo nội dung hiển thị.' },
    { start: 228.36, end: 236.58, text: 'Tất cả văn bản nằm phía dưới \\end{document} sẽ không ảnh hưởng gì đến văn bản đầu ra.' },
    { start: 236.58, end: 257.34, text: 'Trong Preamble, câu lệnh đầu tiên là \\documentclass[thiết lập]{loại tài liệu}, ngoặc vuông chứa thiết lập như cỡ chữ, khổ giấy.' },
    { start: 257.34, end: 286.68, text: 'Ngoặc nhọn chứa loại tài liệu phổ biến như article (bài báo khoa học), report (báo cáo, luận văn), book (sách) hoặc beamer.' },
    { start: 286.68, end: 313.86, text: 'Câu lệnh \\documentclass là bắt buộc khi soạn thảo một văn bản LaTeX.' },
    { start: 313.86, end: 344.94, text: 'Để dùng tính năng mở rộng, ta khai báo \\usepackage{tên_gói_lệnh} ở Preamble rồi gọi các lệnh đó trong phần Document.' },
    { start: 344.94, end: 373.68, text: 'Overleaf là trình soạn thảo LaTeX online miễn phí giúp quản lý thư mục và tệp mã nguồn dễ dàng.' },
    { start: 373.68, end: 402.86, text: 'Khi biên dịch mã trong khoảng \\begin{document} và \\end{document}, văn bản lập tức hiển thị ở khung kết quả bên phải.' },
    { start: 406.88, end: 441.44, text: 'Dùng hai dấu gạch chéo ngược \\\\ để xuống dòng trong LaTeX; nội dung ngoài \\end{document} sẽ bị bỏ qua.' },
  ],
  checkpoints: [
    {
      id: 'preamble-vs-document',
      at: 232,
      reviewStart: 193,
      title: 'Phân biệt Preamble và Document Environment',
      mode: 'teach',
      prompt:
        'Một bạn mới học LaTeX hỏi: vì sao file .tex lại chia làm Preamble và phần nằm giữa \\begin{document} ... \\end{document}? Bạn giải thích giúp bạn ấy nhé!',
      note: 'Nêu được Preamble dùng để cấu hình/khai báo gói lệnh, còn Document Environment chứa nội dung hiển thị ra văn bản.',
    },
    {
      id: 'documentclass-trap',
      at: 295,
      reviewStart: 236,
      title: 'Soi lỗi cú pháp \\documentclass',
      mode: 'trap',
      fallacy: 'Đảo ngược thứ tự ngoặc vuông [thiết lập] và ngoặc nhọn {loại tài liệu} trong \\documentclass.',
      explanation:
        'Cú pháp đúng là \\documentclass[12pt]{article}: ngoặc vuông [ ] đứng trước để truyền thiết lập (cỡ chữ, khổ giấy), ngoặc nhọn { } đứng sau để chọn loại tài liệu.',
      prompt:
        'Fein viết lệnh khai báo: «\\documentclass[article]{12pt}» để tạo một bài báo cỡ chữ 12pt. Theo bạn câu lệnh của Fein sai ở đâu và sửa lại thế nào?',
      note: '',
    },
    {
      id: 'latex-docclass-apply',
      at: 380,
      reviewStart: 295,
      title: 'Câu hỏi kiểm tra từ hocbk.daotao.ai',
      mode: 'apply',
      prompt: 'Đâu là câu lệnh khai báo lớp tài liệu đúng trong LaTeX?',
      choices: [
        '\\documentclass[loại tài liệu]{thiết lập}',
        '\\documentclass[loại tài liệu][thiết lập]',
        '\\documentclass[thiết lập]{loại tài liệu}',
        '\\documentclass[thiết lập][loại tài liệu]',
      ],
      correctIndex: 2,
      choiceExplanations: [
        'đã đảo ngược thứ tự hai cặp ngoặc: loại tài liệu (như article) phải nằm trong ngoặc nhọn { }, còn thiết lập (12pt) nằm trong ngoặc vuông [ ].',
        'dùng sai hai cặp ngoặc vuông liền nhau; LaTeX bắt buộc đối số loại tài liệu phải đặt trong ngoặc nhọn { }.',
        'đúng chuẩn cú pháp LaTeX: tham số tuỳ chọn [thiết lập] đứng trước trong ngoặc vuông, đối số bắt buộc {loại tài liệu} đứng sau trong ngoặc nhọn.',
        'thiếu cặp ngoặc nhọn { } cho đối số bắt buộc {loại tài liệu} nên trình biên dịch LaTeX sẽ báo lỗi.',
      ],
      explanation:
        'Trong LaTeX, tham số tuỳ chọn [thiết lập] (như 12pt, a4paper) luôn đặt trong ngoặc vuông đứng trước, còn đối số bắt buộc {loại tài liệu} (như article, report) đặt trong ngoặc nhọn.',
      note: '',
    },
  ],
};
