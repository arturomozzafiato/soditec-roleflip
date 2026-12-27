# BÁO CÁO SẢN PHẨM DỰ THI HACKATHON 2026
**ĐẠI HỌC BÁCH KHOA HÀ NỘI — CLB SINH VIÊN CHUYỂN ĐỔI SỐ BÁCH KHOA (SoDiTEC)**

---

## TRANG BÌA & THÔNG TIN CHUNG

- **Tên sản phẩm:** **SoDiTEC × RoleFlip**
- **Slogan chính thức:** **Sâu-Đi-Teach** *(Sâu Fein đồng hành — Đi sâu bản chất — Teach lại để hiểu thật)*
- **Mascot & Logo chính thức:** **Sâu Fein** (`/fein-avatar/Fein-SoDiTEC.png`) — Nhân vật sâu xanh mấp máy môi 60fps theo 144 hình thái khẩu hình tiếng Việt
- **Chủ đề / Track dự thi:** Phát hiện lỗ hổng kiến thức & Công nghệ Giáo dục (EdTech AI)
- **Đội thi:** **Thái Tử SoDiTEC**
- **Thành viên:**
  1. **Bùi Khánh Linh** (`ICT-03 - K71`) — Trưởng nhóm · UI/UX & Trải nghiệm học tập
  2. **Trịnh Nhật Minh** (`ICT-03 - K71`) — Thành viên · Kỹ thuật AI & Voice Engine
  3. **Dương Huy Hoàng** (`IT2-03 - K71`) — Thành viên · Hệ thống Backend & Cloud
  4. **Nguyễn Minh Vy** (`ED2-01 - K71`) — Thành viên · Sư phạm số & Tiêu chí đánh giá
- **Website triển khai Live:** `https://roleflip.trinhnhatminh.id.vn`
- **Media & Model Weights CDN:** `https://media.trinhnhatminh.id.vn` (Cloudflare R2, `$0` egress)
- **Thời gian hoàn thiện:** Hà Nội, tháng 12 năm 2026

---

## TÓM TẮT ĐIỀU HÀNH (EXECUTIVE SUMMARY)

**RoleFlip (Sâu-Đi-Teach)** là nền tảng học tập đám mây thế hệ mới kết hợp **Bài giảng Bảng trắng Vector 60fps** và **Trợ lý Socratic Giọng nói Song ngữ Sâu Fein** sử dụng mô hình giọng người thật tự huấn luyện (`F5-TTS Bilingual GPU`). Thay vì để sinh viên xem video thụ động hoặc lạm dụng AI giải hộ bài tập, RoleFlip **đảo chiều vai trò nhận thức** (*Protégé Effect*):

1. **Giảng viên chỉ cần tải lên 1 tệp Syllabus PDF** (tối đa 20 MB / 150 trang) — hệ thống **Autonomous AI Course Studio** tự động thiết kế 20–30 bài giảng, viết kịch bản lý thuyết + ví dụ minh họa, dựng đồ thị hàm số `Oxy` / sơ đồ khối / hình minh họa vector 60fps và lồng giọng AI lên Cloudflare R2 hoàn toàn tự động (hoặc kiểm soát qua 3 cổng duyệt thủ công).
2. **Sinh viên học qua đối thoại giọng nói trực tiếp với Sâu Fein**: Trong lúc xem bài giảng bảng trắng 60fps, video tự động dừng tại các **Checkpoint** (*Đổi vai đứng lớp*, *Soi bẫy lập luận*, *Bài toán ngắn*). Sâu Fein phát hiện ngay **học vẹt** (chép nguyên văn transcript), **vẽ phụ trợ bằng bút đỏ trực tiếp lên bảng trắng** (`FeinCoDrawBoard`) khi sinh viên hiểu sai khái niệm, và gợi ý **cầu nối kiến thức tiên quyết** liên môn.
3. **Phòng thu giọng AI 4 hồ sơ tách biệt & Động cơ giọng nói GPU Scale-to-Zero**: Cho phép 4 thành viên/giảng viên tự thu âm bằng micro phòng thu (`Maono PD200X`), xuất bản giọng chuẩn song ngữ Việt–Anh–Toán STEM với chi phí vận hành rẻ hơn **75–85%** so với API thương mại (VBee) và không giới hạn ký tự.

---

# CHƯƠNG 1: ĐẶT VẤN ĐỀ VÀ CƠ SỞ LÝ THUYẾT

## 1.1 Bối cảnh, thực trạng và bài toán đặt ra

Theo **Quyết định 749/QĐ-TTg** (2020) và **Quyết định 131/QĐ-TTg** (2022) về chuyển đổi số trong giáo dục đại học, video bài giảng số và LMS đã trở thành hạ tầng phổ biến. Tuy nhiên, các nghiên cứu thực nghiệm quy mô lớn chỉ ra **ba điểm nghẽn chí mạng** của việc học qua video truyền thống và AI đại trà:

1. **Suy giảm tập trung & Xao nhãng tâm trí (Mind-Wandering):** Nghiên cứu của **Guo, Kim & Rubin (2014)** trên **6,9 triệu phiên xem MOOC** cho thấy sự tập trung của người học sụt giảm mạnh ngay sau **phút thứ 6**. Đồng thời, nghiên cứu của **Szpunar, Khan & Schacter (2013, tạp chí PNAS)** chứng minh người học trực tuyến dành tới **~40% thời lượng** xem video trong trạng thái xao nhãng tâm trí nếu thiếu các điểm dừng kiểm chứng chủ động.
2. **Ảo tưởng hiểu bài (Illusion of Competence) & "Chiếc nạng nhận thức" AI:** Theo **Bjork & Bjork (2011)**, nghe giảng trôi chảy tạo cảm giác "tưởng đã hiểu" nhưng khi tự diễn đạt lại thì lúng túng. Đáng báo động hơn, khảo sát **HEPI & Kortext (2025)** ghi nhận **88% sinh viên đại học** dùng AI tạo sinh cho bài tập, và thực nghiệm của **Bastani et al. (Wharton/UPenn, tạp chí PNAS 2025)** trên gần 1.000 người học Toán chứng minh nhóm dùng AI giải bài không có rào chắn sư phạm đạt điểm luyện tập cao hơn **48%**, nhưng khi thi thật không có AI lại **thấp hơn 17%** so với nhóm chưa từng dùng AI.
3. **Điểm mù của giảng viên & Chi phí sản xuất học liệu tương tác cao:** Giảng viên lớp đông (100–150 sinh viên/lớp) không thể vấn đáp 1-1 từng người (tốn ~16,7 giờ cho một đợt 10 phút/SV), đồng thời việc tự quay – dựng – lồng tiếng video bài giảng tương tác cho cả kỳ 20–30 buổi tiêu tốn hàng chục giờ công và chi phí API giọng nói thương mại đắt đỏ.

## 1.2 Cơ sở khoa học sư phạm: Hiệu ứng Người dạy (Protégé Effect)

RoleFlip được xây dựng trên nền tảng **Protégé Effect** (**Fiorella & Mayer, 2013**): khi người học chuyển từ *người nghe thụ động* sang *người dạy lại cho người khác* (Sâu Fein) hoặc *người phản biện lỗi sai*, não bộ buộc phải tái cấu trúc mô hình tri thức, lập tức bộc lộ chính xác bước nào đang bị hổng hoặc học vẹt.

## 1.3 So sánh RoleFlip với các giải pháp hiện có trên thị trường

| Tiêu chí đánh giá | LMS / Video truyền thống (Coursera, Edpuzzle) | Chatbot AI đại trà (ChatGPT, Gemini web) | Hệ thống chấm bài thi / Toán (Gradescope, LMS Quiz) | **SoDiTEC × RoleFlip (Sâu-Đi-Teach)** |
| :--- | :--- | :--- | :--- | :--- |
| **Tạo khóa học từ Syllabus PDF** | Giảng viên tự quay, cắt ghép thủ công | Chỉ sinh text rời rạc, không ra khóa học | Không hỗ trợ | **Có (Autonomous 1-click & 3-Gate):** PDF → 20–30 bài giảng bảng trắng 60fps + lồng tiếng R2 |
| **Trải nghiệm bài giảng** | Video MP4 tĩnh, không tương tác bảng | Khung chat văn bản | Đề tĩnh / Form | **Bảng trắng Vector 60fps:** Vẽ đồng bộ lời giảng, bấm vào dòng chữ/công thức để tua âm thanh |
| **Kiểm chứng hiểu thật vs Học vẹt** | Trắc nghiệm tĩnh, dễ khoanh mò | Dễ bị dùng làm công cụ giải hộ | Chỉ đo kết quả cuối | **Vấn đáp Socratic 3 chế độ + Bắt bài học vẹt:** So khớp verbatim transcript & yêu cầu ví dụ tự nghĩ |
| **Phản hồi trực quan khi sai** | Chỉ hiện đáp án đúng/sai | Giải thích chữ dài dòng | Chấm theo rubric | **Co-Draw bút đỏ trên bảng trắng (`FeinCoDrawBoard`)** + **Cầu nối kiến thức tiên quyết** |
| **Giọng nói song ngữ Việt–Anh–STEM** | Giọng thu sẵn cứng nhắc hoặc TTS cơ bản | TTS mặc định, đọc công thức kém | Không có | **F5-TTS GPU tự huấn luyện 4 giọng thật:** Song ngữ Việt–Anh tự nhiên, đọc `ax+b`, `MI1144E` chuẩn xác |
| **Chi phí vận hành (200–500 SV)** | Phí bản quyền cao | Tốn token khi chat dài | Chi phí cao (USD/SV) | **~$4.20 – $8.30/tháng** (rẻ hơn **75–85%** so với VBee API nhờ L4 GPU Scale-to-Zero + R2 `$0` egress) |

## 1.4 Đề xuất giải pháp & Kiến trúc Cloud-Native 4 lớp

Hệ thống được thiết kế theo kiến trúc **Serverless & Scale-to-Zero** trên 4 thành phần đám mây chính:

1. **Tầng Web App & API (`Firebase App Hosting`, `asia-southeast1`):** Next.js 15.5 + React 19 + TypeScript + Tailwind CSS v4 + `node:sqlite` (tự đồng bộ snapshot lên R2 khi nhàn rỗi). Tích hợp **Apple Liquid Glass UI** (`components/liquid-glass/`) và **Google OAuth + HUST Microsoft Entra ID SSO** (`@hust.edu.vn`, `@sis.hust.edu.vn` tự trích xuất MSSV).
2. **Tầng Lưu trữ & CDN (`Cloudflare R2`, `$0` egress):** Lưu trữ MP3 bài giảng, bộ đệm câu thoại theo mã băm **SHA-256** (`getCachedStepTts`), bộ dữ liệu thu âm 48kHz, trọng số mô hình `.safetensors`, và bản sao lưu SQLite.
3. **Tầng Động cơ Giọng nói AI (`Google Cloud Run Serverless GPU` — `1 × NVIDIA L4 24GB`):** Chạy FastAPI `voice-engine/server.py` (v8 Pure FP32 Studio Stable), phục vụ 4 giọng nói của nhóm (`linh` mặc định, `minh`, `hoang`, `vy`) trên 1 GPU duy nhất với `min-instances = 0` (`$0/giờ` khi nghỉ).
4. **Tầng Trí tuệ Sư phạm (`Google Gemini API`):**
   - `gemini-3.5-flash` (**High Thinking**) cho tác giả hóa khóa học từ PDF (chia 2 pha: Lý thuyết sâu + Ví dụ giải chi tiết).
   - `gemini-3.5-flash-lite` (**Low / Minimal Thinking**) cho đối thoại Sâu Fein độ trễ thấp (`< 1s` sau khi dứt lời).

---

# CHƯƠNG 2: PHÂN TÍCH, THIẾT KẾ HỆ THỐNG & HƯỚNG DẪN SỬ DỤNG TOÀN DIỆN

## 2.1 Ma trận tính năng theo 3 vai trò người dùng

| Nhóm phân hệ | Sinh viên (`student`) | Giảng viên (`teacher`) | Quản trị / Studio (`admin`) |
| :--- | :--- | :--- | :--- |
| **Xác thực & Định danh** | Gmail OAuth, Email/Mật khẩu, HUST Microsoft SSO (`@sis.hust.edu.vn` tự nhận MSSV) | `@hust.edu.vn` SSO hoặc Mã Giảng viên (`ROLEFLIP_TEACHER_CODE`) | Gmail chính chủ hoặc mã Admin trong Secret Manager (`ROLEFLIP_ADMIN_CODE`) (`minh`, `linh`, `hoang`, `vy`) |
| **Sâu Fein Toàn cục (Mọi trang)** | Nút Sâu Fein góc phải / Hero: Liquid Glass chat dock, auto-mic `0.5s`, 144 viseme lip-sync 60fps, chọn 4 giọng, điều hướng bằng giọng nói (MCP Web Actions) | Điều hướng nhanh bằng giọng nói tới `/teacher/ai-course`, `/teacher/instructor`, `/teacher/voice-studio` | Chuyển nhanh phòng thu và kiểm thử giọng trực tiếp |
| **Học tập & Bảng trắng 60fps** | Xem bảng trắng vẽ từng nét 60fps; click vào công thức/dòng chữ để tua âm thanh; 3 loại Checkpoint; Sửa câu nói; Cầu nối tiên quyết; Co-Draw bút đỏ | Tạo thủ công (`/teacher/new`) hoặc Tạo tự động từ Syllabus PDF (`/teacher/ai-course`) | — |
| **Chỉnh sửa sau xuất bản** | Học luôn phiên bản mới nhất | Sửa từng bảng, đổi layout (`illustration`, `graph`, `diagram_graph`, `flow`, `compare`, `code`, `notes`), sửa lời thoại & **Regenerate Video/Audio** (tận dụng R2 cache) | — |
| **LMS & Lớp học** | Danh mục `/courses`, Ghi danh `/courses/[id]`, Thảo luận khóa học, Báo cáo cá nhân `/my-reports` | Quản lý danh sách lớp, Phổ điểm, Bài thi/Tự luận ORA, Xuất điểm eHUST (`/teacher/instructor`), CMS Studio (`/teacher/studio`), Ngân hàng câu hỏi (`/teacher/libraries`) | — |
| **Phòng thu Giọng nói AI** | Chọn nghe 1 trong 4 giọng Fein | **Phòng thu Giọng Cá nhân** (`TeacherPersonalVoiceStudio`): thu câu mẫu để tạo giọng giảng viên riêng | **4 Phòng thu Độc lập** (`/teacher/voice-studio`): Maono PD200X DSP 48kHz, phím tắt `Space`/`B`, xuất bản `ref_anchor` nóng lên GPU |

---

## 2.2 HƯỚNG DẪN SỬ DỤNG TOÀN DIỆN (A–Z USER GUIDE)

### Phần A: Dành cho Sinh viên — Học sâu cùng Sâu Fein ("Sâu-Đi-Teach")

#### 1. Đăng nhập & Định danh MSSV (`/login`)
- Truy cập `https://roleflip.trinhnhatminh.id.vn/login`.
- Chọn **Đăng nhập bằng Microsoft (HUST SSO)** nếu dùng email `@sis.hust.edu.vn` (hệ thống tự động tách MSSV, ví dụ `minh.tn2614819@sis.hust.edu.vn` → `202614819`), hoặc chọn **Google (Gmail)** / **Email & Mật khẩu**.

#### 2. Trợ lý Sâu Fein Toàn cục trên mọi trang (`FeinGlobalAssistant`)
- Ở góc dưới bên phải bất kỳ trang nào (hoặc nút **Nói chuyện với Fein** trên Trang chủ `/`), bấm vào **Sâu Fein** (96×96px) để mở khung **Apple Liquid Glass**.
- **Chọn giọng Fein:** Bấm vào bộ chọn giọng để đổi giữa 4 giọng thật: **Khánh Linh (Mặc định - Nữ)**, **Nhật Minh (Nam)**, **Huy Hoàng (Nam)**, **Minh Vy (Nữ)**.
- **Nói chuyện tự nhiên:** Micro tự động bật với bộ phát hiện ngắt câu **0.5 giây**. Khi Sâu Fein trả lời, khẩu hình 144 viseme chuyển động 60fps theo 4 dải tần formant giọng nói.
- **Điều khiển trang web bằng giọng nói (MCP Web Actions):** Thử nói *"Mở danh mục khóa học"* hoặc *"Xem báo cáo của tôi"* — Sâu Fein sẽ tự động điều hướng trình duyệt tới đúng trang.

#### 3. Tham gia Khóa học & Học trên Bảng trắng Tương tác 60fps (`/courses`, `/learn/[id]`)
- Vào **Khoá học** (`/courses`), chọn môn học và bấm **Ghi danh** (Enroll) để vào học và tham gia mục **Thảo luận**.
- Trong phòng học (`/learn/[id]`):
  - **Xem bảng trắng 60fps:** Chữ viết tay (`Patrick Hand`), công thức toán (`KaTeX`/Unicode), đồ thị `Oxy` (hàm bậc nhất, `x²`, `x³`, `sin`, `cos`, `exp`, `log`, `√x`, `1/x`, phân phối chuẩn), sơ đồ cây/mạng (`diagram_graph`), và 16 biểu tượng minh họa trực quan (`cart`, `basket`, `venn`, `apple`, `book`, `cube`, `flask`...) được vẽ từng nét đồng bộ với giọng giảng.
  - **Tua nhanh thông minh:** Bấm trực tiếp vào **bất kỳ dòng chữ hay công thức nào trên bảng trắng** để tua âm thanh đến đúng giây giảng nội dung đó.
  - **Tương tác tại Checkpoint:** Khi video dừng ở điểm kiểm tra:
    - *Đổi vai đứng lớp (`teach`):* Giải thích lại khái niệm bằng lời của chính mình (nói hoặc gõ). Nếu chép nguyên văn bài giảng, Fein sẽ phát hiện **học vẹt** và yêu cầu lấy ví dụ thực tế.
    - *Soi bẫy lập luận (`trap`):* Chỉ ra lỗi sai trong mệnh đề mà Fein đưa ra.
    - *Bài toán ngắn (`apply`):* Chọn đáp án trắc nghiệm và xem giải thích chi tiết.
  - **Bảng trắng Bút đỏ (`FeinCoDrawBoard`) & Cầu nối Tiên quyết:** Nếu bạn trả lời hổng kiến thức nền, Fein tự động vẽ phác thảo **nét bút đỏ** ngay lên bảng trắng để sửa lỗi tư duy và hiện thẻ **Cầu nối kiến thức** nhảy thẳng về bài học nền tảng liên quan.

#### 4. Theo dõi Báo cáo Cá nhân (`/my-reports`)
- Xem lại toàn bộ lịch sử bài đã học, điểm số từng Checkpoint, nhận xét của Sâu Fein, đánh giá của giảng viên và liên kết quay lại đúng đoạn bài giảng cần ôn.

---

### Phần B: Dành cho Giảng viên — Tạo khóa học AI & Quản trị lớp

#### 1. Đăng nhập vai trò Giảng viên
- Đăng nhập bằng email `@hust.edu.vn` qua **Microsoft SSO**, hoặc vào `/login` → nhập **Mã Giảng viên** (`ROLEFLIP_TEACHER_CODE`).

#### 2. Tạo toàn bộ Khóa học từ Syllabus PDF (`/teacher/ai-course`)
- Tải lên tệp **Syllabus PDF** (tối đa 20 MB / 150 trang), điền Tên môn học, Mã học phần (VD: `MI1144E`), số lượng bài giảng mục tiêu (`20–30` bài).
- **Chế độ Autonomous (Mặc định BẬT):** Tick thêm **Tự động xuất bản (Auto-Publish)** nếu muốn xuất bản ngay. Hệ thống tự động chia chương, soạn 20–30 kịch bản (Lý thuyết + Ví dụ), vẽ bảng trắng và lồng giọng AI lên R2 trong nền (có thông báo chuông khi hoàn tất).
- **Chế độ 3 Cổng Duyệt (Tắt Autonomous):**
  - *Cổng 1 (`plan_review`):* Thêm/xóa/sắp xếp lại danh sách bài giảng.
  - *Cổng 2 (`script_review`):* Kiểm tra nội dung từng bảng và lời thoại trước khi lồng tiếng.
  - *Cổng 3 (`voicing`):* Tổng hợp giọng nói lên Cloudflare R2.

#### 3. Chỉnh sửa Toàn diện sau Xuất bản (`/teacher/edit/[id]`)
- Bấm **Chỉnh sửa toàn diện** trên bất kỳ bài giảng nào (kể cả khóa đã xuất bản).
- Sửa tiêu đề, thêm/xóa/đảo thứ tự bảng (`board`), đổi loại bố cục (`illustration`, `graph`, `diagram_graph`, `flow`, `compare`, `code`, `notes`), sửa lời thoại và Checkpoint.
- Bấm **Regenerate Video/Audio**: Chỉ những câu thoại bị thay đổi mới gọi GPU tổng hợp lại; các câu giữ nguyên được lấy tức thì từ **Cloudflare R2 SHA-256 Cache** (`$0` GPU).

#### 4. Tạo Bài thủ công, CMS Studio, Ngân hàng câu hỏi & Quản lý lớp
- **`/teacher/new`:** Tải MP4 có sẵn hoặc dán link YouTube, nhập/tạo transcript có mốc thời gian, để Gemini Flash gợi ý tối đa 3 Checkpoint, nghe thử giọng Fein và xuất bản.
- **`/teacher/studio`:** Quản lý cấu trúc chương/bài của các khóa học (CMS Studio).
- **`/teacher/libraries`:** Quản lý Ngân hàng câu hỏi dùng chung.
- **`/teacher/instructor`:** Quản lý danh sách lớp (**Roster**), xem **Phổ điểm** (`Grades`), quản lý kỳ thi & **Tự luận ORA** (`Exams`), và **Xuất điểm chuẩn eHUST** (`Export`).
- **`/teacher/reports/[id]`:** Xem chi tiết bài làm của từng sinh viên, đối chiếu nguyên văn câu trả lời với rubric và chỉnh sửa điểm/nhận xét cuối cùng.

---

### Phần C: Dành cho Quản trị viên (Admin) — Phòng thu Giọng AI 4 Hồ sơ (`/teacher/voice-studio`)

1. **Truy cập bảo mật:** Chỉ 4 thành viên đội thi (`minh`, `linh`, `hoang`, `vy`) đăng nhập bằng Gmail chính chủ, hoặc người có mã Admin, mới mở được `/teacher/voice-studio` (người dùng khác bị chặn `403` bởi `<AdminGate />`).
2. **Thu âm chuẩn Studio 48kHz:**
   - Cắm micro USB (hệ thống tự nhận diện `Maono PD200X` qua `classifyMicrophoneLabel`).
   - Đọc theo 5 nhóm kịch bản (bao gồm mục **Special Notation 15 phút** luyện số `1000`, mã môn `MI1144E`, biểu thức `ax + b = 0`).
   - Dùng phím tắt **`Space`** để Bắt đầu/Dừng thu, phím **`B`** để reset bộ đếm `0.0s` và thu lại ngay lập tức.
   - Bộ xử lý `voice-dsp.ts` tự động lọc thông cao 75Hz loại ù bàn, cắt khoảng lặng, chuẩn hóa âm lượng `-20 LUFS` và lưu 48kHz WAV lên R2.
3. **Kích hoạt giọng trực tiếp:** Bấm **Kích hoạt giọng Fein** ở bất kỳ bản thu sạch nào để xuất bản `ref_anchor.wav` + `ref_anchor.txt` và gửi lệnh `/v1/reload?voice_id=...` làm mới GPU Cloud Run ngay lập tức.

---

## 2.3 Giải pháp ổn định giọng nói mặc định Bùi Khánh Linh (Voice Engine Architecture)

Trong quá trình phát triển, nhóm phát hiện hiện tượng **lệch phát âm (pronunciation drift)** khi fine-tune riêng bộ trọng số cho giọng **Bùi Khánh Linh** (~20 phút sạch) so với bộ trọng số nền **Trịnh Nhật Minh** (697 clips / 89.19 phút / 265 epochs đã hội tụ song ngữ Việt–Anh–STEM). Để giữ **Khánh Linh là giọng mặc định của Sâu Fein** nhưng đạt độ chuẩn phát âm của **Nhật Minh**, hệ thống triển khai 3 cơ chế kỹ thuật trong `voice-engine/`:

1. **Base-Model + Target-Anchor Zero-Shot Conditioning (`VOICE_BASE_ANCHOR_IDS="linh"` trong `voice-engine/server.py`):** Sử dụng trọng số DiT đã hội tụ phát âm 265 epochs của Nhật Minh làm xương sống ngữ âm, kết hợp với `ref_anchor.wav` + `ref_anchor.txt` chuẩn phòng thu của Khánh Linh. F5-TTS Flow Matching tự động giữ nguyên ngữ âm Việt–Anh–Toán của mô hình gốc và ánh xạ âm sắc (timbre) sang giọng Khánh Linh.
2. **Linear Weight Interpolation — Model Soup (`voice-engine/blend_linh_minh.py`):** Nội suy tuyến tính trọng số `W_out = (1 - α)·W_minh + α·W_linh` (`α = 0.35`) giúp cân bằng độ rõ chữ của mô hình 265-epoch và sắc thái giọng nữ của Khánh Linh, đồng thời tự động chọn anchor sạch nhất (5–9 giây, tốc độ 10–18 ký tự/giây, không bị clip).
3. **Joint 1:1 Multi-Speaker Replay Fine-Tuning (`voice-engine/train_linh_joint.py`):** Huấn luyện lại trên tập trộn cân bằng 1:1 giữa dữ liệu sạch của Minh và Linh (40 epochs, `lr = 8e-6`) để chống quên thảm họa (*catastrophic forgetting*).

---

## 2.4 Bảo mật & Quyền riêng tư dữ liệu

- **Phân quyền 3 lớp:** Bảo vệ route phía server qua HMAC-signed cookies (`lib/auth.ts`), chặn truy cập chéo vai trò (`student` / `teacher` / `admin`).
- **Bảo mật đáp án & chống gian lận:** Khóa đáp án và tiêu chí chấm lưu hoàn toàn phía server; chỉ gửi nhận xét sau khi sinh viên nộp lượt trả lời; hỗ trợ **Idempotency Key** chống gửi trùng báo cáo khi rớt mạng.
- **Ẩn danh khi gọi AI & Tuân thủ Luật Bảo vệ dữ liệu cá nhân 91/2025/QH15:** Không gửi họ tên, email hay MSSV thực của sinh viên vào prompt Gemini hoặc log LLM.

---

# CHƯƠNG 3: GIAO DIỆN HỆ THỐNG VÀ KẾT QUẢ KIỂM THỬ THỰC TẾ

## 3.1 Hệ thống giao diện & Nhận diện thương hiệu

- **Bảng màu chính thức:** SoDiTEC Deep Navy (`#003366`), Academic Navy (`#0B3B66`), Fein Ocean Sapphire (`#0284C7`), Sky Highlight (`#38BDF8`), Pure Studio Surface (`#F8FAFC`), Slate Ink (`#0F172A`).
- **Hệ chữ (Typography):** `Be Vietnam Pro` (UI & tiêu đề), `Patrick Hand` (chữ viết tay trên bảng trắng 60fps), `JetBrains Mono` (mã nguồn, thông số kỹ thuật, công thức).
- **Hiệu ứng Apple Liquid Glass:** Thanh điều hướng `GlassTabs`, nút `GlassButton`, `GlassCard`, thông báo `GlassToaster` tạo cảm giác hiện đại, nhẹ nhàng trên cả desktop và mobile.

## 3.2 Kết quả kiểm thử tự động xác thực trên mã nguồn (`main`)

Toàn bộ các bài kiểm thử sau đã được chạy trực tiếp trên mã nguồn hiện tại và đạt kết quả **100% PASS**:

| Hạng mục kiểm thử | Lệnh / Công cụ kiểm chứng | Kết quả thực tế | Phạm vi bao phủ |
| :--- | :--- | :--- | :--- |
| **Kiểm tra kiểu tĩnh TypeScript** | `npm run typecheck` (`tsc --noEmit`) | **0 lỗi (PASS)** | Toàn bộ Next.js App Router, API routes, components và thư viện `lib/` |
| **Bộ kiểm thử đơn vị & tích hợp** | `npm test` (`tsx --test tests/*.test.ts`) | **61 / 61 PASS (100%)** *(4.49s)* | Auth & HUST/SIS SSO, Pure-TS MP3/R2, Autonomous & 3-Gate AI Pipeline, Rote-Copy Detection, Fein Co-Draw & Knowledge Graph, Whiteboard Vector Engine, Bilingual STEM Verbalizer, Voice Studio DSP 48kHz, Idempotency & Security Guards |
| **Kiểm tra cú pháp Python Voice Engine** | `python -m py_compile` | **PASS (Exit 0)** | `server.py`, `blend_linh_minh.py`, `train_linh_joint.py` |

---

# CHƯƠNG 4: ĐÁNH GIÁ, CHIẾN LƯỢC PHÁT TRIỂN VÀ BÀI TOÁN TÀI CHÍNH

## 4.1 Đánh giá ưu điểm và hạn chế hiện tại

### Ưu điểm nổi bật
- **Tính hoàn thiện End-to-End cao:** Từ nhập Syllabus PDF → tạo 20–30 bài giảng bảng trắng 60fps → đối thoại giọng nói 60fps với 144 viseme → chấm bài & xuất điểm eHUST, mọi phân hệ đều chạy thực tế.
- **Chi phí vận hành siêu thấp nhờ tự chủ Voice Engine:** Tiết kiệm **75–85%** chi phí so với thuê API TTS thương mại, không bị giới hạn ký tự hàng tháng.
- **Độ tin cậy kỹ thuật đã kiểm chứng:** 61/61 bài test tự động PASS, `tsc --noEmit` 0 lỗi.

### Hạn chế trung thực & Hướng khắc phục
- **Độ trễ khởi động nguội (Cold Start) của Cloud Run GPU:** Khi `min-instances = 0`, lần gọi đầu tiên sau thời gian nghỉ dài mất ~18–25 giây để nạp mô hình lên NVIDIA L4. *Khắc phục:* Tự động bắn `/api/tts/warmup` ngay khi người dùng mở trang học (`use-fein-gpu-wake.ts`).
- **Chất lượng dữ liệu thu âm cá nhân:** Giọng thu mới của thành viên cần tối thiểu ~30–60 phút dữ liệu sạch, đọc đều nhịp. *Khắc phục:* Đã áp dụng kiến trúc Base-Model + Target-Anchor & Model Soup (`blend_linh_minh.py`) để giữ phát âm chuẩn ngay lập tức.
- **Cần thêm dữ liệu đo kiểm thực địa (Pilot) quy mô lớp học thật:** Nhóm ưu tiên triển khai thí điểm tại CLB SoDiTEC và các lớp học phần ĐHBK Hà Nội ngay sau vòng thi để thu thập số liệu cải thiện điểm số thực tế (Pre/Post-test).

## 4.2 Lộ trình phát triển 12 tháng

1. **Giai đoạn 1 (Quý 1/2027 — Thí điểm tại CLB SoDiTEC & ĐHBK Hà Nội):** Hoàn thiện bộ dữ liệu đánh giá 50–100 sinh viên thật (đo độ trễ P95, tỷ lệ hiểu sâu sau 48h), tinh chỉnh 4 giọng nói AI chuẩn studio.
2. **Giai đoạn 2 (Quý 2/2027 — Mở rộng đa môn STEM & Lập trình):** Tối ưu thư viện đồ thị 2D/3D, hỗ trợ thêm các môn Giải tích, Đại số, Điện tử cho CNTT, Cấu trúc dữ liệu & Giải thuật.
3. **Giai đoạn 3 (Quý 3–4/2027 — Thương mại hóa B2B Trường/CLB & Freemium):** Đóng gói tích hợp LMS (Moodle/Canvas/eHUST), mở rộng mô hình cấp phép theo Khoa/Viện và gói Pro cho sinh viên ôn thi.

## 4.3 Dự trù kinh phí & So sánh TCO (Self-Hosted L4 GPU vs VBee API)

*(Tỷ giá tham chiếu: `1 USD ≈ 25.400 VNĐ`)*

| Kịch bản vận hành | Hạ tầng sử dụng | Chi phí / Tháng (USD) | Chi phí / Tháng (VNĐ) | Ghi chú |
| :--- | :--- | :---: | :---: | :--- |
| **Kịch bản A: Demo CLB / Ít tải** (`< 50` SV, 1 khóa 20 bài/tháng) | `.id.vn` miễn phí + Cloudflare Free + R2 Free (`<10GB`) + Blaze Free + L4 GPU (~35 phút) | **~$0.56 – $1.50** | **~15.000 – 38.000 ₫** | Rẻ hơn một ly trà sữa |
| **Kịch bản B: Sản xuất 200–500 SV (Khuyến nghị — Self-Hosted L4 GPU)** | 4 khóa mới (80 bài/tháng) + 5.000 lượt Fein nói chuyện (~3.2h L4 GPU) + R2 `$0` egress | **~$4.20 – $8.30** | **~107.000 – 210.000 ₫** | **Tiết kiệm 75–85%** |
| **Kịch bản C: Cùng tải 200–500 SV dùng VBee API thương mại** | 1.5M – 2M ký tự TTS/tháng | ~$20.60 – $44.20 | ~527.000 – 1.120.000 ₫ | Bị giới hạn ký tự hàng tháng |

## 4.4 Quy mô thị trường (TAM – SAM – SOM) & Kinh tế đơn vị (Unit Economics)

- **TAM (Tổng thị trường):** ~2,06 triệu sinh viên đại học Việt Nam (Bộ GD&ĐT 2024–2025).
- **SAM (Thị trường mục tiêu):** >1,28 triệu sinh viên Khối ngành V (Kỹ thuật/CNTT: >707.600 SV) và Khối ngành III (Kinh tế: >576.000 SV) có nhu cầu học các môn nền tảng & tự học qua video.
- **SOM (12–18 tháng đầu):** 10.000 – 30.000 sinh viên tại ĐHBK Hà Nội (9.600–9.800 SV/khóa) và cụm trường kỹ thuật tại Hà Nội (UET, PTIT, HUCE, UTC).
- **Unit Economics (Gói Pro 59.000 ₫/học kỳ):** Chi phí AI + GPU + R2 phân bổ cho 1 sinh viên hoạt động chỉ khoảng **~3.500 – 5.500 ₫/học kỳ** → Biên lợi nhuận gộp đạt **> 90%**. Chỉ cần **~50–70 sinh viên Pro/kỳ** là đủ hòa vốn toàn bộ chi phí Cloud cố định.

---

# KẾT LUẬN & TÀI LIỆU THAM KHẢO

## Kết luận
**SoDiTEC × RoleFlip (Sâu-Đi-Teach)** không chỉ là một ý tưởng trình diễn Hackathon mà là một hệ thống EdTech đám mây hoàn chỉnh từ khâu sản xuất học liệu tự động (PDF → Bảng trắng 60fps), tương tác đối thoại giọng nói song ngữ Sâu Fein, đến động cơ giọng nói GPU tự chủ chi phí siêu thấp và quy trình quản trị điểm giảng viên.

## Tài liệu tham khảo
1. **Thủ tướng Chính phủ (2020, 2022).** *Quyết định 749/QĐ-TTg* và *Quyết định 131/QĐ-TTg* về chuyển đổi số trong giáo dục và đào tạo.
2. **Bastani, H., Bastani, O., et al. (2025).** *Generative AI without guardrails can harm learning: Evidence from high school mathematics.* PNAS, Vol. 122, Issue 26.
3. **Guo, P. J., Kim, J., & Rubin, R. (2014).** *How video production affects student engagement: An empirical study of MOOC videos.* ACM Learning@Scale.
4. **Szpunar, K. K., Khan, N. Y., & Schacter, D. L. (2013).** *Interpolated memory tests reduce mind wandering and improve learning of online lectures.* PNAS, 110(16), 6313–6317.
5. **Fiorella, L., & Mayer, R. E. (2013).** *The relative benefits of learning by teaching and teaching expectancy.* Contemporary Educational Psychology, 38(4), 281–288.
6. **Bjork, E. L., & Bjork, R. A. (2011).** *Making things hard on yourself, but in a good way: Creating desirable difficulties to enhance learning.*
7. **Bộ Giáo dục và Đào tạo Việt Nam (2024–2025).** *Báo cáo tổng kết năm học và thống kê quy mô sinh viên đại học theo khối ngành.*
