# CANVA PITCH DECK BLUEPRINT — SoDiTEC × RoleFlip ("Sâu-Đi-Teach")

> **Hướng dẫn sử dụng Blueprint này với Canva Plugin:**
> Sau khi bạn bấm **Add / Install** trên thẻ plugin **Canva** trong chat, chỉ cần nhắn *"Hãy tạo slide Canva theo file `docs/Canva_Slide_Blueprint_RoleFlip_2026.md`"*, hệ thống sẽ tự động gọi Canva MCP server để dựng bộ 14 slide đúng chuẩn nhận diện bên dưới.

---

## 1. HỆ THỐNG NHẬN DIỆN & DESIGN TOKENS (CANVA BRAND KIT)

| Thành phần | Giá trị chuẩn (Từ `palette-cmyk-rgb-hex.json` & `app/layout.tsx`) |
| :--- | :--- |
| **Tên sản phẩm & Co-Brand** | **SoDiTEC × RoleFlip** |
| **Slogan chính thức** | **Sâu-Đi-Teach** |
| **Mascot & Logo chính** | **Sâu Fein** (`public/fein-avatar/Fein-SoDiTEC.png`) + Logo SoDiTEC (`public/brand/logo-horizontal-crop.png`) |
| **Màu chủ đạo 1 (Primary Deep)** | SoDiTEC Deep Navy `#003366` (Tiêu đề lớn, nền slide bìa/kết) |
| **Màu chủ đạo 2 (Academic)** | Academic Navy `#0B3B66` (Thẻ nhấn, viền bảng) |
| **Màu nhấn (Accent)** | Fein Ocean Sapphire `#0284C7` & Sky Highlight `#38BDF8` (Nút CTA, số liệu nổi bật, từ "Flip") |
| **Nền sáng (Studio Surface)** | Pure Studio Surface `#F8FAFC` (Nền các slide nội dung, giữ cảm giác Apple Liquid Glass) |
| **Màu chữ chính (Ink)** | Slate Ink `#0F172A` |
| **Font Tiêu đề & Nội dung** | **Be Vietnam Pro** (Bold 700/800 cho Heading, Regular/Medium 400/500 cho Body) |
| **Font Bảng trắng / Chú thích** | **Patrick Hand** (Dùng cho các thẻ callout bảng trắng, lời thoại Sâu Fein) |
| **Font Số liệu / Code / Tech** | **JetBrains Mono** (Dùng cho thông số API, chi phí, kết quả test `61/61 PASS`) |

---

## 2. CẤU TRÚC 14 SLIDE CHI TIẾT (TỶ LỆ 16:9 — 1920×1080)

### Slide 1: Trang Bìa (Cover)
- **Nền:** Gradient `#003366` → `#0B3B66` với hiệu ứng Liquid Glass card mờ ở trung tâm.
- **Visual:** Logo `SoDiTEC × RoleFlip` ở góc trên trái; **Mascot Sâu Fein** (`Fein-SoDiTEC.png`) kích thước lớn bên phải.
- **Nội dung chính:**
  - Tagline: `TRACK: PHÁT HIỆN LỖ HỔNG KIẾN THỨC · HACKATHON 2026`
  - Tiêu đề lớn: **SoDiTEC × RoleFlip**
  - Slogan nổi bật (`#38BDF8`): **Sâu-Đi-Teach** — *Học sâu bản chất qua bảng trắng 60fps & đối thoại giọng nói cùng Sâu Fein*
  - Footer: Đội **Thái Tử SoDiTEC** · `https://roleflip.trinhnhatminh.id.vn`

### Slide 2: Đội Thi & Vai Trò (Team & Identity)
- **Nền:** `#F8FAFC` với 4 thẻ Liquid Glass.
- **Tiêu đề:** Đội **Thái Tử SoDiTEC** — K71 ĐHBK Hà Nội
- **4 Thẻ Thành viên:**
  1. **Bùi Khánh Linh** (`ICT-03 - K71`) — Trưởng nhóm · UI/UX & Giọng mặc định Sâu Fein
  2. **Trịnh Nhật Minh** (`ICT-03 - K71`) — Thành viên · Kỹ thuật AI & Voice Engine (`F5-TTS`)
  3. **Dương Huy Hoàng** (`IT2-03 - K71`) — Thành viên · Hệ thống Backend & Cloud
  4. **Nguyễn Minh Vy** (`ED2-01 - K71`) — Thành viên · Sư phạm số & Rubric đánh giá

### Slide 3: Vấn Đề Cốt Lõi & Bằng Chứng Khoa Học (The Problem)
- **Tiêu đề:** Tại sao xem video bài giảng & dùng AI đại trà vẫn **hổng kiến thức**?
- **3 Con số biết nói (JetBrains Mono cỡ lớn `#0284C7`):**
  - **Phút thứ 6:** Thời điểm tập trung khi xem video MOOC bắt đầu sụt giảm mạnh (*Guo et al., 2014 — 6,9 triệu phiên xem*) + **40%** thời gian bị xao nhãng tâm trí (*Szpunar et al., PNAS 2013*).
  - **-17% điểm thi thật:** Sinh viên dùng AI không có rào chắn sư phạm đạt điểm luyện tập cao hơn 48% nhưng **điểm thi thật thấp hơn 17%** (*Bastani et al., Wharton / PNAS 2025*).
  - **16,7 giờ:** Thời gian giảng viên phải bỏ ra nếu vấn đáp 10 phút/SV cho lớp 100 người — bất khả thi.

### Slide 4: Giải Pháp Đảo Chiều Vai Trò — "Sâu-Đi-Teach"
- **Visual:** Sơ đồ 2 cột đối lập: *Học thụ động cũ* vs *RoleFlip (Protégé Effect — Fiorella & Mayer, 2013)*.
- **Thông điệp cốt lõi:** Chuyển sinh viên từ *người nghe* thành **người dạy lại cho Sâu Fein** và **người phản biện lỗi sai** ngay trên bảng trắng tương tác 60fps.

### Slide 5: Tính Năng 1 — Autonomous Syllabus PDF → 30 Bài Giảng (Teacher Superpower)
- **Tiêu đề:** 1 Tệp Syllabus PDF → Khóa học Bảng trắng 60fps Hoàn chỉnh
- **3 Bước trực quan:**
  1. Upload **Syllabus PDF** (tới 20MB / 150 trang) tại `/teacher/ai-course`.
  2. **Gemini Flash (High Thinking)** tự động chia 20–30 bài, viết kịch bản Lý thuyết + Ví dụ, dựng đồ thị `Oxy` & sơ đồ khối.
  3. Tổng hợp giọng nói AI lên **Cloudflare R2** (`$0` egress) — hỗ trợ cả chế độ **Autonomous** lẫn **3-Gate duyệt thủ công**.
- **Visual:** Ảnh chụp màn hình `09_teacher_ai_course_studio.png`.

### Slide 6: Tính Năng 2 — Bảng Trắng Vector 60fps & Sâu Fein 144 Viseme
- **Tiêu đề:** Không phải Video MP4 tĩnh — Bảng trắng Vector Vẽ Từng Nét 60fps
- **Điểm nhấn:**
  - Chữ viết tay (`Patrick Hand`), công thức toán, đồ thị `Oxy`, sơ đồ cây `diagram_graph`, 16 hình minh họa (`cart`, `venn`, `basket`...).
  - **Click-to-Seek:** Bấm vào bất kỳ dòng công thức nào trên bảng để tua âm thanh đến đúng giây đó.
  - **Sâu Fein 144 Viseme:** Khớp khẩu hình tiếng Việt 60fps theo 4 dải tần formant + bộ nhận diện ngắt câu **0.5 giây**.
- **Visual:** Ảnh chụp `06_learn_whiteboard_60fps.png` + `03_sau_fein_liquid_glass.png`.

### Slide 7: Tính Năng 3 — Vấn Đáp Socratic 3 Chế Độ & Bắt Bài Học Vẹt
- **Tiêu đề:** Kiểm Chứng Hiểu Thật — Không Thể "Học Vẹt" Hay Khoanh Mò
- **4 Khối tính năng:**
  1. **Đổi vai đứng lớp (`teach`):** Giải thích bằng lời mình.
  2. **Soi bẫy lập luận (`trap`):** Tìm lỗi sai ngụy biện.
  3. **Bắt bài học vẹt (Rote-Copy Detection):** Phát hiện chép nguyên văn transcript & bắt lấy ví dụ thực tế.
  4. **Co-Draw Bút Đỏ (`FeinCoDrawBoard`) & Cầu nối Tiên quyết:** Vẽ trực tiếp nét đỏ lên bảng khi SV sai & nhảy về bài nền tảng.

### Slide 8: Tính Năng 4 — Chỉnh Sửa Sau Xuất Bản & Hệ Sinh Thái LMS Toàn Diện
- **Tiêu đề:** Toàn Quyền Kiểm Soát Của Giảng Viên & Quản Trị Lớp Học
- **Nội dung:**
  - **Post-Publish Editor (`/teacher/edit/[id]`):** Sửa từng bảng, đổi layout, sửa lời thoại + **Cloudflare R2 SHA-256 Cache** (chỉ câu sửa mới gọi GPU).
  - **Instructor Hub (`/teacher/instructor`):** Quản lý lớp (**Roster**), **Phổ điểm**, **Tự luận ORA**, **Xuất điểm chuẩn eHUST**.
  - **HUST Microsoft Entra ID SSO:** Tự nhận diện `@sis.hust.edu.vn` & trích xuất MSSV; `@hust.edu.vn` vào thẳng quyền Giảng viên.

### Slide 9: Tính Năng 5 — Phòng Thu Giọng AI 4 Hồ Sơ & Động Cơ Giọng Nói GPU
- **Tiêu đề:** Tự Chủ Giọng Nói Song Ngữ Việt–Anh–STEM (Rẻ Hơn 75–85% VBee)
- **Nội dung:**
  - **4 Phòng thu Độc lập (`/teacher/voice-studio`):** `Khánh Linh (Mặc định)`, `Nhật Minh`, `Huy Hoàng`, `Minh Vy` — lọc tạp âm 75Hz, chuẩn hóa `-20 LUFS`, phím tắt `Space`/`B`.
  - **Ổn định phát âm giọng Khánh Linh:** Kết hợp mô hình nền 265-epoch của Nhật Minh + Anchor chuẩn của Khánh Linh & Model Soup (`blend_linh_minh.py`).
  - **MCP Voice Navigation:** Ra lệnh bằng giọng nói để Sâu Fein mở bất kỳ trang nào trên web.

### Slide 10: So Sánh Cạnh Tranh (Competitive Matrix)
- **Bảng so sánh ngắn gọn (4 cột):**
  - *LMS / Video truyền thống (Edpuzzle, Coursera)* vs *ChatGPT / AI đại trà* vs *Gradescope* vs **SoDiTEC × RoleFlip (Sâu-Đi-Teach)**.
- **4 Điểm thắng tuyệt đối:** Autonomous PDF→Whiteboard 60fps · Bắt học vẹt + Co-Draw bút đỏ · Voice Engine tự chủ song ngữ STEM · Chi phí thấp hơn 75–85%.

### Slide 11: Kiến Trúc Cloud-Native 4 Lớp & Kết Quả Kiểm Thử Thực Tế
- **Sơ đồ 4 lớp:** `Firebase App Hosting (Next.js 15)` ↔ `Cloudflare R2 ($0 egress)` ↔ `Cloud Run L4 GPU (Scale-to-Zero)` ↔ `Gemini 3.5 Flash / Flash-Lite`.
- **Bảng Kiểm Chứng Thực Tế (JetBrains Mono):**
  - `tsc --noEmit`: **0 lỗi (PASS)**
  - `npm test`: **61 / 61 PASS (100%)** trong 4.49s
  - `voice-engine`: **FP32 Studio Stable v8**, 4 giọng trên 1 GPU L4 (`min-instances = 0`)

### Slide 12: Tối Ưu Chi Phí (TCO) & Bài Toán Tài Chính (Unit Economics)
- **Biểu đồ cột so sánh (Tải 200–500 SV/tháng):**
  - **Dùng VBee API thương mại:** ~527.000 – 1.120.000 ₫/tháng (bị giới hạn ký tự).
  - **RoleFlip Self-Hosted L4 GPU + R2:** **~107.000 – 210.000 ₫/tháng** (**Tiết kiệm 75–85%**, không giới hạn ký tự).
- **TAM – SAM – SOM & Hòa vốn:**
  - TAM: 2,06 triệu SV VN | SAM: >1,28 triệu SV Khối V & III | SOM: 10.000–30.000 SV ĐHBK & cụm kỹ thuật HN.
  - Gói Pro **59.000 ₫/kỳ** → Biên lợi nhuận gộp **>90%**, hòa vốn chỉ với **50–70 SV trả phí**.

### Slide 13: Demo Trực Tiếp (Live Demo Cue Slide)
- **Nền:** `#003366` tối giản, chính giữa đặt Mascot **Sâu Fein** + QR Code `https://roleflip.trinhnhatminh.id.vn`.
- **4 Điểm chạm Demo trên sân khấu:**
  1. Nói với Sâu Fein mở `/teacher/ai-course` (Voice Navigation)
  2. Xem bảng trắng 60fps + Click-to-Seek
  3. Thử trả lời chép nguyên văn → Bị Fein bắt học vẹt + Vẽ bút đỏ
  4. Xem báo cáo giảng viên & eHUST Export

### Slide 14: Lộ Trình & Kết Luận (Roadmap & Closing)
- **Lộ trình 3 giai đoạn:**
  - *Q1/2027:* Pilot 50–100 SV tại CLB SoDiTEC & ĐHBK Hà Nội (thu thập Pre/Post-test thật).
  - *Q2/2027:* Mở rộng đa môn STEM (Giải tích, Đại số, Điện tử CNTT, DSA).
  - *Q3–Q4/2027:* Tích hợp LMS (Moodle/Canvas/eHUST) & Freemium + B2B Khoa/Viện.
- **Lời kết lớn:** **SoDiTEC × RoleFlip — Sâu-Đi-Teach** | *Cảm ơn Ban Giám Khảo!*
