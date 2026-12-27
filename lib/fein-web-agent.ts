export type FeinWebAction =
  | { type: 'navigate'; href: string; label: string }
  | { type: 'click'; selector: string; label: string }
  | { type: 'focus'; selector: string; label: string }
  | { type: 'scroll'; selector: string; label: string }
  | { type: 'back'; label: string }
  | { type: 'scroll_top'; label: string }
  | { type: 'scroll_bottom'; label: string }
  | { type: 'toggle_chat'; open: boolean; label: string };

export const ALLOWED_STATIC_ROUTES = new Set([
  '/',
  '/courses',
  '/my-reports',
  '/login',
  '/teacher',
  '/teacher/ai-course',
  '/teacher/voice-studio',
  '/teacher/studio',
  '/teacher/libraries',
  '/teacher/instructor',
  '/teacher/new',
]);

export const FEIN_SITE_MAP_PROMPT = `
CẤU TRÚC TRANG WEB & CÔNG CỤ ĐIỀU KHIỂN (MCP WEB ACTIONS):
Bạn có khả năng điều khiển trực tiếp trình duyệt bằng mảng "actions". Khi người dùng RA LỆNH mở trang hoặc thao tác trên trang, hãy trả về action tương ứng trong "actions" để thực hiện ngay. Khi họ chỉ HỎI về một tính năng, hãy trả lời bằng lời và đưa trang liên quan vào "suggestedLinks".

Danh sách route & hành động hợp lệ:
1. Tạo khoá học tự động từ file đề cương PDF (Giảng viên):
   - { "type": "navigate", "href": "/teacher/ai-course", "label": "Mở trang Tạo khoá học từ PDF" }
   - Nếu người dùng muốn chọn file PDF ngay: thêm { "type": "click", "selector": "[data-fein-action='pick-syllabus-pdf']", "label": "Mở chọn tệp PDF" }
2. Phòng thu giọng AI cá nhân / Ghi âm giọng chính mình / Huấn luyện giọng (Giảng viên):
   - { "type": "navigate", "href": "/teacher/voice-studio", "label": "Mở Phòng thu giọng cá nhân" }
   - Nếu người dùng muốn huấn luyện & lưu giọng ngay: thêm { "type": "click", "selector": "[data-fein-action='train-self-voice']", "label": "Huấn luyện & Lưu giọng" }
3. Tạo bài học mới thủ công (Giảng viên):
   - { "type": "navigate", "href": "/teacher/new", "label": "Mở trình tạo bài học mới" }
4. Phòng Giảng viên & Hộp thư báo cáo học viên:
   - { "type": "navigate", "href": "/teacher", "label": "Mở Phòng Giảng viên" }
   - Cuộn tới báo cáo mới: { "type": "scroll", "selector": "#teacher-recent-reports", "label": "Xem báo cáo học viên" }
   - Cuộn tới thư viện bài giảng: { "type": "scroll", "selector": "#studio-lessons-heading", "label": "Xem thư viện bài giảng" }
5. Quản lý lớp, Phổ điểm, Coi thi, Tự luận & Xuất eHUST (Giảng viên):
   - { "type": "navigate", "href": "/teacher/instructor", "label": "Mở Quản lý lớp & Thi" }
   - Chuyển tab: "[data-fein-tab='roster']" | "[data-fein-tab='grades']" | "[data-fein-tab='exams']" | "[data-fein-tab='export']"
6. Soạn khoá học, chỉnh sửa cấu trúc khoá học (Giảng viên):
   - { "type": "navigate", "href": "/teacher/studio", "label": "Mở trang Soạn khoá học" }
7. Ngân hàng câu hỏi:
   - { "type": "navigate", "href": "/teacher/libraries", "label": "Mở Ngân hàng câu hỏi" }
8. Danh mục khoá học (Mọi người dùng):
   - { "type": "navigate", "href": "/courses", "label": "Mở Danh mục khoá học" }
9. Báo cáo học tập cá nhân (Sinh viên):
   - { "type": "navigate", "href": "/my-reports", "label": "Mở Báo cáo học tập" }
10. Đăng nhập / Tạo tài khoản:
   - { "type": "navigate", "href": "/login", "label": "Mở trang Đăng nhập" }

QUY TẮC:
- Chỉ trả về actions khi người dùng thực sự muốn mở/chuyển trang hoặc thao tác. Nếu họ chỉ hỏi kiến thức thuần túy (VD: "giải thích định lý Pythagoras"), để "actions": [].
- Chỉ dùng các selector đã liệt kê ở trên.
`;

export function sanitizeFeinActions(
  raw: unknown,
  validCourseHrefs: Set<string>,
): FeinWebAction[] {
  if (!Array.isArray(raw)) return [];
  const out: FeinWebAction[] = [];
  for (const item of raw.slice(0, 3)) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const type = String(obj.type || '');
    const label = String(obj.label || '').slice(0, 60).trim();
    if (type === 'navigate') {
      const href = String(obj.href || '').trim();
      if (ALLOWED_STATIC_ROUTES.has(href) || validCourseHrefs.has(href)) {
        out.push({ type: 'navigate', href, label: label || `Mở ${href}` });
      }
    } else if (type === 'back' || type === 'scroll_top' || type === 'scroll_bottom') {
      out.push({
        type,
        label:
          label ||
          (type === 'back'
            ? 'Quay lại trang trước'
            : type === 'scroll_top'
              ? 'Cuộn lên đầu trang'
              : 'Cuộn xuống cuối trang'),
      });
    } else if (type === 'click' || type === 'focus' || type === 'scroll') {
      const selector = String(obj.selector || '').trim();
      const marked = /^\[data-fein-(?:action|tab)=['"][a-zA-Z0-9_-]+['"]\]$/.test(selector);
      // Fein may point at any section, but only press buttons that were marked for it.
      if (marked || (type !== 'click' && /^#[a-zA-Z0-9_-]+$/.test(selector))) {
        out.push({ type, selector, label: label || 'Thực hiện thao tác' });
      }
    }
  }
  return out;
}

function stripVi(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase();
}

const COMMAND =
  /^(?:(?:fein|phin|oi|a|nhe|hay|lam on|vui long|please|giup|cho|ho|dum|em|minh|toi|anh|chi|ban|muon|can|co the|ngay|luon)\s+)*(?:mo|vao|chuyen|di|toi|dua|dan|sang|qua|ve|quay|lui|xem|bat|hien|an|dong|tat|cuon|keo|len|xuong|tao|them|lam|soan|quan ly|sinh|nhap|upload|tai|thu|ghi|train|huan|luyen|dang|tim|open|go|back|scroll|show)(?:\s|$)/;
const QUESTION =
  /\b(?:la gi|the nao|tai sao|vi sao|bao nhieu|bao gio|khi nao|o dau|lam sao|cach nao|giai thich|dinh nghia|chung minh|khac nhau|so sanh|vi du|nghia la|what|why|how|when)\b/;

/** An order to the website ("mở trang chủ", "khóa học"), as opposed to a question that mentions a page. */
export function isWebCommand(message: string): boolean {
  const said = stripVi(message.trim()).replace(/[.!?,;:]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!said || QUESTION.test(said)) return false;
  return COMMAND.test(said) || said.split(' ').length <= 4;
}

/**
 * Deterministic fast-path intent detector so common teacher/student commands
 * ALWAYS trigger instant (<20ms) navigation & DOM interaction on both client and server.
 */
export function inferInstantWebActions(
  message: string,
  teacher: boolean,
  pathname: string,
): FeinWebAction[] {
  const m = message.toLocaleLowerCase('vi').trim();
  const ascii = stripVi(m);

  // Leaving the page in the middle of a question would lose what the reader was doing.
  if (!isWebCommand(message)) return [];

  // 0. Toggle chat bubble / scroll / back / home
  if (/\b(an|dong|tat)\s*(khung\s*)?(chat|hoi thoai|bubble)\b/.test(ascii)) {
    return [{ type: 'toggle_chat', open: false, label: 'Ẩn khung hội thoại' }];
  }
  if (/\b(mo|hien|bat|xem)\s*(khung\s*)?(chat|hoi thoai|bubble)\b/.test(ascii)) {
    return [{ type: 'toggle_chat', open: true, label: 'Hiện khung hội thoại' }];
  }
  if (/\b(quay lai|trang truoc|lui lai|go back)\b/.test(ascii) || ascii === 'back') {
    return [{ type: 'back', label: 'Quay lại trang trước' }];
  }
  if (/\b(len dau trang|cuon len dau|ve dau trang|scroll top)\b/.test(ascii)) {
    return [{ type: 'scroll_top', label: 'Lên đầu trang' }];
  }
  if (/\b(xuong cuoi trang|cuon xuong cuoi|keo xuong cuoi|scroll bottom)\b/.test(ascii)) {
    return [{ type: 'scroll_bottom', label: 'Xuống cuối trang' }];
  }
  if (/\b(trang chu|trang chinh|ve trang chu|mo trang chu|homepage|home)\b/.test(ascii)) {
    return pathname === '/' ? [] : [{ type: 'navigate', href: '/', label: 'Về Trang chủ' }];
  }

  // 1. Tạo khoá học (từ file PDF / syllabus hoặc nói ngắn gọn "tạo khóa học")
  if (
    /(tao|lam|sinh|nhap|upload|tai).*(khoa hoc|bai giang).*(file|tep|pdf|syllabus|de cuong|tai lieu)/.test(
      ascii,
    ) ||
    /(file|pdf|syllabus|de cuong).*(tao|sinh).*(khoa hoc)/.test(ascii) ||
    /\b(tao khoa hoc|tao khoa hoc moi|lam khoa hoc|ai course|tao khoa ai)\b/.test(ascii)
  ) {
    if (!teacher) {
      return [{ type: 'navigate', href: '/login', label: 'Đăng nhập Giảng viên' }];
    }
    const acts: FeinWebAction[] = [];
    if (pathname !== '/teacher/ai-course') {
      acts.push({ type: 'navigate', href: '/teacher/ai-course', label: 'Mở Tạo khoá học AI' });
    }
    acts.push({
      type: 'focus',
      selector: "[data-fein-action='pick-syllabus-pdf']",
      label: 'Tới mục chọn tệp PDF',
    });
    return acts;
  }

  // 2. Ghi âm giọng chính mình / Phòng thu giọng / Huấn luyện giọng
  if (
    /(ghi am|thu am|thu giong|phong thu|voice studio|giong (cua )?(minh|toi|chinh minh|ca nhan)|train giong|huan luyen giong|luyen giong)/.test(
      ascii,
    )
  ) {
    if (!teacher) {
      return [{ type: 'navigate', href: '/login', label: 'Đăng nhập Giảng viên' }];
    }
    const acts: FeinWebAction[] = [];
    if (pathname !== '/teacher/voice-studio') {
      acts.push({ type: 'navigate', href: '/teacher/voice-studio', label: 'Mở Phòng thu giọng cá nhân' });
    }
    if (/(train|huan luyen|luu giong)/.test(ascii)) {
      acts.push({
        type: 'scroll',
        selector: "[data-fein-action='train-self-voice']",
        label: 'Tới nút Huấn luyện & Lưu giọng',
      });
    }
    return acts;
  }

  // 3. Tạo bài học mới thủ công
  if (/\b(tao|them)\s*bai\s*(hoc|giang)\s*moi\b/.test(ascii) && teacher) {
    return [{ type: 'navigate', href: '/teacher/new', label: 'Mở trình tạo bài học mới' }];
  }

  // 4. Quản lý lớp, phổ điểm, thi, ORA, eHUST
  if (/\b(quan ly lop|pho diem|coi thi|tu luan|ora|ehust|chung chi|ghi danh|instructor)\b/.test(ascii) && teacher) {
    const acts: FeinWebAction[] = [];
    if (pathname !== '/teacher/instructor') {
      acts.push({ type: 'navigate', href: '/teacher/instructor', label: 'Mở Quản lý lớp & Thi' });
    }
    if (/\b(pho diem|cham lai)\b/.test(ascii)) {
      acts.push({ type: 'click', selector: "[data-fein-tab='grades']", label: 'Mở tab Phổ điểm' });
    } else if (/\b(coi thi|bai thi|ky thi|tu luan|ora)\b/.test(ascii)) {
      acts.push({ type: 'click', selector: "[data-fein-tab='exams']", label: 'Mở tab Thi & Tự luận' });
    } else if (/\b(ehust|chung chi|xuat)\b/.test(ascii)) {
      acts.push({ type: 'click', selector: "[data-fein-tab='export']", label: 'Mở tab Chứng chỉ & eHUST' });
    }
    return acts;
  }

  // 5. Phòng Giảng viên / Teacher Hub
  if (/\b(phong giang vien|trang giang vien|goc giang vien|bang dieu khien giang vien|teacher)\b/.test(ascii)) {
    return pathname === '/teacher'
      ? []
      : [{ type: 'navigate', href: '/teacher', label: 'Mở Phòng Giảng viên' }];
  }

  // 6. Xem báo cáo / kết quả học tập
  if (/\b(bao cao|ket qua hoc|xem diem|diem cua toi|tien do hoc|my reports)\b/.test(ascii)) {
    if (teacher && !/\b(cua toi|sinh vien|ca nhan)\b/.test(ascii)) {
      return [
        ...(pathname === '/teacher'
          ? []
          : [{ type: 'navigate' as const, href: '/teacher', label: 'Mở Phòng Giảng viên' }]),
        { type: 'scroll', selector: '#teacher-recent-reports', label: 'Tới hộp thư báo cáo' },
      ];
    }
    return pathname === '/my-reports'
      ? []
      : [{ type: 'navigate', href: '/my-reports', label: 'Mở Báo cáo học tập' }];
  }

  // 7. Soạn khoá học / Ngân hàng câu hỏi
  if (/\b(cms|studio|soan khoa hoc)\b/.test(ascii) && teacher) {
    return [{ type: 'navigate', href: '/teacher/studio', label: 'Mở trang Soạn khoá học' }];
  }
  if (/\b(ngan hang cau hoi|thu vien cau hoi)\b/.test(ascii) && teacher) {
    return [{ type: 'navigate', href: '/teacher/libraries', label: 'Mở Ngân hàng câu hỏi' }];
  }

  // 8. Danh mục khoá học (linh hoạt cả câu ngắn)
  if (
    /\b(danh muc khoa hoc|danh sach khoa hoc|xem khoa hoc|mo khoa hoc|cac khoa hoc|khoa hoc|courses)\b/.test(
      ascii,
    )
  ) {
    return pathname === '/courses'
      ? []
      : [{ type: 'navigate', href: '/courses', label: 'Mở Danh mục khoá học' }];
  }

  // 9. Đăng nhập / Đăng ký / Tạo tài khoản
  if (/\b(dang nhap|dang ky|tao tai khoan|login|sign in|register)\b/.test(ascii)) {
    return pathname === '/login'
      ? []
      : [{ type: 'navigate', href: '/login', label: 'Mở trang Đăng nhập' }];
  }

  return [];
}
