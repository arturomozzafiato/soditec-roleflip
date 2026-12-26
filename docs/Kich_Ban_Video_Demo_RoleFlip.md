# KỊCH BẢN VIDEO DEMO TOÀN DIỆN — SoDiTEC × RoleFlip ("Sâu-Đi-Teach")

- **Thời lượng mục tiêu:** 4 phút 30 giây (270 giây)
- **Định dạng quay:** 1280×720 hoặc 1920×1080 @ 60fps (bắt buộc 60fps để thấy rõ nét vẽ bảng trắng và khẩu hình 144 viseme của Sâu Fein)
- **Môi trường khuyến nghị:** `https://roleflip.trinhnhatminh.id.vn` (hoặc `http://127.0.0.1:3167` qua `npm run demo`)
- **Mẹo an toàn sân khấu:** Bật sẵn server hoặc mở sẵn tab để warm-up Cloud Run L4 GPU (`/api/tts/warmup`) trước khi bấm quay 30 giây.

---

## BẢNG PHÂN CẢNH CHI TIẾT (SCENE 1 – SCENE 8)

### Scene 1: Mở đầu, Nhận diện Sâu Fein & Slogan "Sâu-Đi-Teach" (0:00 – 0:25)
- **Màn hình:** Trang chủ `/` (`https://roleflip.trinhnhatminh.id.vn`).
- **Thao tác UI:**
  1. Rê chuột qua header **SoDiTEC × RoleFlip** (hiển thị logo Sâu Fein mới) và badge **SoDiTEC × RoleFlip · Sâu-Đi-Teach**.
  2. Bấm vào **Sâu Fein** (96×96px ở góc phải dưới hoặc nút **Nói chuyện với Fein**).
  3. Khung **Apple Liquid Glass** mở ra mượt mà, không làm mờ nội dung trang.
- **Lời bình (Voiceover):**
  > *"Xin chào Ban Giám Khảo! Đây là **SoDiTEC × RoleFlip** với slogan **Sâu-Đi-Teach** — nền tảng biến bài giảng thụ động thành lớp học bảng trắng 60fps có trợ lý giọng nói Sâu Fein đồng hành. Để bắt đầu, mình chỉ cần chạm vào Sâu Fein..."*

---

### Scene 2: Sâu Fein Toàn Cục, 144 Viseme Lip-Sync & Điều Hướng Giọng Nói MCP (0:25 – 1:00)
- **Màn hình:** Khung Liquid Glass Sâu Fein trên `/`.
- **Thao tác UI:**
  1. Chỉ vào bộ chọn 4 giọng thật (`Khánh Linh - Mặc định`, `Nhật Minh`, `Huy Hoàng`, `Minh Vy`).
  2. Nói (hoặc gõ nhanh): *"Fein ơi, mở trang tạo khóa học từ file PDF giúp mình."*
  3. Sâu Fein trả lời bằng giọng Khánh Linh (môi mấp máy 60fps theo 144 viseme) và **tự động chuyển trình duyệt** sang `/teacher/ai-course` qua MCP Web Actions.
- **Lời bình:**
  > *"Sâu Fein sở hữu 144 hình thái khẩu hình tiếng Việt 60fps, nghe ngắt câu chỉ 0.5 giây và nói bằng giọng thật của thành viên đội thi. Đặc biệt, Fein có thể điều khiển trực tiếp trang web bằng giọng nói — chỉ một câu nói, hệ thống tự động mở ngay trang Tạo khóa học AI."*

---

### Scene 3: Autonomous & 3-Gate Syllabus PDF-to-Whiteboard Course Studio (1:00 – 1:40)
- **Màn hình:** `/teacher/ai-course` (`AiCourseStudioClient`).
- **Thao tác UI:**
  1. Cho thấy nút **Tải lên Syllabus PDF** (hỗ trợ tới 20MB / 150 trang) và chế độ **Autonomous (Tự động hoàn toàn)** + **Auto-Publish**.
  2. Chuyển nhanh sang chế độ **3-Gate** để minh họa Cổng 1 (`plan_review`: thêm/sắp xếp chương bài) và Cổng 2 (`script_review`: xem trước bảng trắng & lời thoại) hoặc mở 1 job đã hoàn thành để xem danh sách 20–30 bài giảng vừa được sinh ra.
- **Lời bình:**
  > *"Giảng viên chỉ cần tải lên một file Syllabus PDF của môn học. Ở chế độ Autonomous, Gemini Flash High-Thinking tự động thiết kế 20–30 bài giảng, viết kịch bản lý thuyết lẫn ví dụ giải chi tiết, vẽ đồ thị và tổng hợp giọng nói lên Cloudflare R2 hoàn toàn tự động."*

---

### Scene 4: Phòng Học Bảng Trắng Vector 60fps & Click-to-Seek (1:40 – 2:20)
- **Màn hình:** `/learn/[id]` (`LearnRoomClient` + `WhiteboardStage`).
- **Thao tác UI:**
  1. Bấm **Play** để bài giảng bắt đầu: chữ viết tay (`Patrick Hand`), công thức toán, đồ thị hàm số `Oxy` / sơ đồ cây `diagram_graph` / hình minh họa `cart` & `venn` vẽ từng nét 60fps đồng bộ với giọng giảng.
  2. **Bấm trực tiếp vào một dòng công thức trên bảng trắng** để chứng minh tính năng **Click-to-Seek** (âm thanh nhảy tức thì tới đúng giây giảng dòng đó).
- **Lời bình:**
  > *"Không phải video MP4 nặng nề, mỗi bài giảng là bảng trắng Vector 60fps vẽ từng nét theo lời giảng — hỗ trợ từ đồ thị Oxy, sơ đồ cây đến hình minh họa trực quan. Sinh viên có thể bấm vào bất kỳ dòng công thức nào trên bảng để nghe lại đúng đoạn đó."*

---

### Scene 5: 3 Chế Độ Checkpoint, Bắt Bài Học Vẹt & Co-Draw Bút Đỏ (2:20 – 3:05)
- **Màn hình:** Checkpoint bên trong `/learn/[id]`.
- **Thao tác UI:**
  1. Video tự dừng ở Checkpoint **Đổi vai đứng lớp (`teach`)**.
  2. Thử **nhập/nói nguyên văn** một câu trong transcript → Sâu Fein phát hiện ngay **học vẹt (Rote-Copy Detection)** và yêu cầu diễn đạt lại kèm ví dụ thực tế.
  3. Trả lời sai một ý khái niệm → Sâu Fein tự động **vẽ phác thảo bằng bút đỏ trực tiếp lên bảng trắng (`FeinCoDrawBoard`)** để chỉ ra chỗ hổng và gợi ý **Cầu nối kiến thức tiên quyết**.
  4. Lướt nhanh qua Checkpoint **Soi bẫy lập luận (`trap`)** và **Bài toán ngắn (`apply`)**.
- **Lời bình:**
  > *"Tại điểm dừng Checkpoint, sinh viên phải giảng lại cho Sâu Fein nghe. Nếu chép nguyên văn bài giảng, Fein lập tức bắt bài học vẹt. Nếu hiểu sai bản chất, Fein dùng bút đỏ vẽ trực tiếp lên bảng trắng để sửa tư duy và gợi ý bài học nền tảng."*

---

### Scene 6: Chỉnh Sửa Sau Xuất Bản & R2 SHA-256 Cache (3:05 – 3:30)
- **Màn hình:** `/teacher/edit/[id]` (`Editor.tsx`).
- **Thao tác UI:**
  1. Mở trình chỉnh sửa trên một bài học đã xuất bản.
  2. Sửa một câu thoại trên 1 bảng, đổi kiểu layout (ví dụ `graph` hoặc `illustration`), rồi bấm **Regenerate Video/Audio**.
- **Lời bình:**
  > *"Giảng viên vẫn toàn quyền chỉnh sửa từng bảng, từng nét vẽ và lời thoại ngay cả sau khi khóa học đã xuất bản. Nhờ bộ đệm SHA-256 trên Cloudflare R2, chỉ câu nào sửa mới gọi GPU tổng hợp lại — các câu còn lại tái sử dụng trong tích tắc với chi phí 0 đồng."*

---

### Scene 7: Phòng Thu Giọng AI 4 Hồ Sơ & Động Cơ Giọng Nói GPU (3:30 – 4:05)
- **Màn hình:** `/teacher/voice-studio` (`VoiceStudioClient.tsx`).
- **Thao tác UI:**
  1. Đăng nhập Admin (hoặc minh họa chuyển giữa 4 phòng thu độc lập: `minh`, `linh`, `hoang`, `vy`).
  2. Chỉ vào bộ lọc mic `Maono PD200X`, mục **Special Notation** (đọc `1000`, `MI1144E`, `ax + b = 0`), phím tắt `Space`/`B` và nút **Kích hoạt giọng Fein** làm mới GPU Cloud Run tức thì.
- **Lời bình:**
  > *"Động cơ giọng nói của RoleFlip chạy trên 1 GPU NVIDIA L4 Scale-to-Zero, tự huấn luyện từ phòng thu 48kHz tích hợp sẵn trên web. Nhờ vậy, RoleFlip tiết kiệm 75–85% chi phí so với thuê API thương mại, không giới hạn ký tự và phát âm chuẩn song ngữ Việt–Anh–Toán STEM."*

---

### Scene 8: Quản Trị Lớp Học, Báo Cáo & Kết Thúc (4:05 – 4:30)
- **Màn hình:** `/teacher/instructor` & `/my-reports`.
- **Thao tác UI:**
  1. Lướt qua các tab của Giảng viên: **Roster (Danh sách lớp)**, **Grades (Phổ điểm)**, **Exams (Tự luận ORA)**, **Export (Xuất điểm eHUST)**.
  2. Mở `/my-reports` cho thấy báo cáo cá nhân của sinh viên kèm link ôn lại đúng đoạn còn yếu.
  3. Quay về Trang chủ `/` kết thúc ở logo **Sâu Fein — Sâu-Đi-Teach**.
- **Lời bình:**
  > *"Cuối cùng, mọi dữ liệu học tập được tổng hợp thành báo cáo cá nhân cho sinh viên và bảng phổ điểm, xuất file eHUST cho giảng viên. SoDiTEC × RoleFlip — Sâu-Đi-Teach: Học sâu qua đối thoại, sẵn sàng cho lớp học số. Xin cảm ơn Ban Giám Khảo!"*
