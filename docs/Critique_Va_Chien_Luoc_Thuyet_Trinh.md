# ĐÁNH GIÁ PHẢN BIỆN TOÀN DIỆN (CRITIQUE) & CHIẾN LƯỢC THUYẾT TRÌNH HACKATHON 2026

> **Mục tiêu tài liệu:** Soi chiếu thẳng thắn sản phẩm **SoDiTEC × RoleFlip (Sâu-Đi-Teach)** dưới góc nhìn của **Ban Giám Khảo Kỹ thuật & Sư phạm**, đồng thời đối chiếu trực tiếp với hồ sơ & slide của đội đối thủ **Methus (GDG 6 KRYPTON)** để tối đa hóa tỷ lệ chiến thắng ngày thi 27/12.

---

## 1. ĐIỂM MẠNH VƯỢT TRỘI CỦA ROLEFLIP SO VỚI ĐỐI THỦ (WINNING EDGES)

1. **Độ sâu kỹ thuật thực chiến (Deep Tech) vượt trội:**
   - Trong khi nhiều đội Hackathon chỉ gọi API LLM/TTS có sẵn, RoleFlip **tự xây dựng toàn bộ động cơ giọng nói song ngữ F5-TTS trên Cloud Run L4 GPU**, **bộ xử lý DSP 48kHz ngay trên trình duyệt**, **trình dựng bảng trắng Vector 60fps** (không phải MP4 nặng nề), và **hệ thống lip-sync 144 viseme theo 4 dải tần formant**.
   - Đây là điểm cộng cực lớn trước giám khảo kỹ thuật: *“Đội tự làm chủ công nghệ lõi để giải quyết bài toán chi phí (giảm 75–85% so với VBee) và bài toán phát âm thuật ngữ STEM song ngữ”*.
2. **Trải nghiệm Demo có tính "Wow" thị giác & thính giác cao:**
   - **Apple Liquid Glass UI + Sâu Fein mấp máy môi 60fps + Bút đỏ Co-Draw vẽ thẳng lên bảng trắng + Điều hướng trang web bằng giọng nói (MCP Web Actions)** tạo ấn tượng sân khấu mạnh hơn rất nhiều so với giao diện form/OCR tĩnh.
3. **Tính hoàn thiện End-to-End cho cả 3 vai trò:**
   - Không chỉ dừng ở màn hình học sinh, RoleFlip có sẵn **HUST Microsoft Entra ID SSO** (tự tách MSSV), **Autonomous Syllabus PDF-to-Course**, **Post-Publish Editor có R2 SHA-256 Cache**, và **Instructor Hub xuất điểm eHUST**.

---

## 2. NHỮNG "CỜ ĐỎ" (RED FLAGS) CẦN XỬ LÝ GẤP TRƯỚC NGÀY THI 27/12

### Cờ đỏ #1 (NGHIÊM TRỌNG NHẤT): Số liệu khảo sát giả lập trong cuộc họp
- **Vấn đề phát hiện trong biên bản họp 17/12:** Nhóm có nhắc đến *"biểu mẫu khảo sát và số liệu giả lập cho biểu mẫu đã hoàn tất"*.
- **Phán xét của Giám khảo:** Nếu Ban Giám Khảo hỏi sâu *"Các bạn khảo sát ở đâu, bao nhiêu sinh viên, có bảng raw data không?"* mà bị phát hiện là **số liệu giả lập**, **điểm uy tín sẽ rớt xuống 0 ngay lập tức**, thậm chí bị đánh trượt vì thiếu trung thực khoa học.
- **Hành động bắt buộc:**
  1. **Tuyệt đối KHÔNG đưa số liệu khảo sát giả lập vào slide hay hồ sơ.**
  2. Thay bằng **2 nguồn số liệu thật 100%**:
     - **Nghiên cứu khoa học đã công bố:** *Guo et al. (2014, 6.9M MOOC views)*, *Szpunar et al. (PNAS 2013, 40% mind-wandering)*, *Bastani et al. (Wharton / PNAS 2025, -17% exam score)*, *HEPI (2025, 88% AI usage)*.
     - **Số liệu kỹ thuật & kiểm thử thật từ hệ thống:** `61/61` unit/integration tests PASS (`4.49s`), `0` lỗi TypeScript, `697` studio clips (`89.19 phút`, `265 epochs`), tiết kiệm `75–85%` chi phí vận hành so với VBee API.
  3. **Chạy Mini-Pilot thật (chỉ cần 15–20 bạn trong CLB SoDiTEC):** Cho 15–20 bạn học thử 1 bài trên `roleflip.trinhnhatminh.id.vn` trong 2 ngày tới, thu thập phản hồi thật (ảnh chụp form + điểm Pre/Post) để có số liệu thật 100% đưa lên slide.

### Cờ đỏ #2: Rủi ro giọng nói Khánh Linh bị ngọng / sai phát âm khi Demo trực tiếp
- **Vấn đề:** Giọng Khánh Linh là giọng mặc định nhưng đang phát âm sai nhiều.
- **Hành động:**
  1. Đã cập nhật `voice-engine/server.py` để dùng **trọng số 265-epoch hội tụ của Nhật Minh + Anchor sạch của Khánh Linh** (`VOICE_BASE_ANCHOR_IDS="linh"`), đồng thời có `blend_linh_minh.py` (Model Soup) và `train_linh_joint.py` (Joint Replay).
  2. **Kiểm tra nghe thử 5 câu demo trước khi lên sân khấu:** Bắt buộc test trước đúng các câu sẽ demo trên sân khấu; nếu câu nào còn chưa ưng, tận dụng **R2 SHA-256 Cache** để pre-warm / cache trước âm thanh sạch.

### Cờ đỏ #3: Bài toán định vị — Tránh loãng giữa "Làm khóa học từ PDF" và "Phát hiện lỗ hổng"
- **So sánh với đối thủ Methus:** Methus tập trung rất gọn vào 1 mũi nhọn duy nhất: *"Giải tích 1 & Đại số tuyến tính — Ôn đúng chỗ hổng"*. Trong khi đó, RoleFlip có quá nhiều tính năng hay (tạo khóa học từ PDF, phòng thu giọng, bảng trắng 60fps, Sâu Fein toàn cục, quản lý lớp eHUST...) nên nếu kể dàn trải, giám khảo sẽ bị **ngợp** và quên mất **Track dự thi: Phát hiện lỗ hổng kiến thức**.
- **Cách khắc phục khi thuyết trình:**
  - Dùng **1 câu neo duy nhất** xuyên suốt bài nói: *"RoleFlip tạo ra lớp học bảng trắng 60fps chỉ từ 1 file PDF, nhưng cốt lõi là dùng Sâu Fein đối thoại Socratic để **bắt bài học vẹt và phát hiện chính xác lỗ hổng kiến thức** ngay trong lúc học."*
  - Nhấn mạnh chuỗi: **Chép nguyên văn → Bị bắt học vẹt → Hiểu sai → Fein vẽ bút đỏ lên bảng + nhảy về kiến thức tiên quyết**.

### Cờ đỏ #4: Rủi ro mạng / Cold Start GPU trên sân khấu
- **Vấn đề:** Cloud Run L4 GPU (`min-instances = 0`) mất ~18–25s nếu bị cold start ngay lúc bấm Demo.
- **Hành động:**
  - Trước lượt thi của đội **1–2 phút**, mở sẵn tab `https://roleflip.trinhnhatminh.id.vn` để frontend tự động gọi `/api/tts/warmup` giữ GPU nóng sẵn.
  - Chuẩn bị sẵn **video demo dự phòng** (quay bằng `scripts/record-feature-demo.py` ở 60fps) phòng trường hợp Wi-Fi hội trường chập chờn.

### Cờ đỏ #5: Thiếu nội dung khóa học mẫu đa dạng (Lời khuyên từ Mentor Tuấn Phạm)
- **Trong cuộc họp 17/12**, anh Tuấn Phạm khuyên rất chuẩn: nên có thêm khóa học **Toán / LaTeX / Giải tích / Điện tử cho CNTT** thay vì chỉ 1 môn đơn lẻ.
- **Hành động:** Dùng chính `/teacher/ai-course` tạo sẵn **2–3 khóa học mẫu chuẩn** (VD: *Điện tử cho CNTT*, *Giải tích 1 / Đại số tuyến tính*, *Nhập môn LaTeX & AI*) và kiểm tra kỹ 1–2 bài đầu tiên bằng trình Edit (`/teacher/edit/[id]`) để không có lỗi hiển thị công thức khi giám khảo tự bấm vào xem.

---

## 3. SO SÁNH TRỰC DIỆN: METHUS (ĐỐI THỦ) vs. ROLEFLIP (CHÚNG TA)

| Yếu tố | Methus (GDG 6 KRYPTON) | RoleFlip (Thái Tử SoDiTEC) | Lợi thế nghiêng về ai? |
| :--- | :--- | :--- | :--- |
| **Chiều sâu bài toán hẹp** | Tập trung rất sắc vào Toán ĐH (GT1, ĐSTT) + SymPy | Phủ rộng nhiều môn từ Syllabus PDF + Socratic + Bảng trắng | Methus sắc về 1 ngách; RoleFlip mạnh về **nền tảng mở rộng** |
| **Công nghệ tự chủ (Deep Tech)** | Dùng Gemini + Groq + SymPy + Supabase/Vercel | **Tự huấn luyện F5-TTS GPU**, 144 viseme, Vector 60fps, Liquid Glass | **RoleFlip thắng rõ rệt** về độ khó kỹ thuật tự chủ |
| **Trải nghiệm Demo sân khấu** | Chụp ảnh giấy thi → OCR → Chat vấn đáp | **Nói chuyện 2 chiều với Sâu Fein 60fps**, bút đỏ Co-Draw, Voice Navigation | **RoleFlip có hiệu ứng sân khấu cao hơn hẳn** |
| **Hồ sơ & Số liệu kiểm chứng** | Hồ sơ 31 trang rất bài bản, có bảng test + unit economics | Trước đây thiếu hồ sơ chuẩn & có nguy cơ dùng số khảo sát giả | Đã khắc phục bằng bộ Hồ sơ mới + **61/61 test thật** |

---

## 4. CHECKLIST 7 VIỆC CẦN LÀM NGAY TRƯỚC NGÀY THI 27/12

1. [ ] **Gỡ bỏ mọi số liệu khảo sát giả lập**; chạy Mini-Pilot thật trên 15–20 sinh viên CLB SoDiTEC trong 48 giờ tới.
2. [ ] **Kích hoạt cấu hình giọng Khánh Linh mới** (`VOICE_BASE_ANCHOR_IDS="linh"` trên Cloud Run hoặc chạy `blend_linh_minh.py --promote`) và nghe thử 5 câu demo.
3. [ ] **Tạo sẵn 2–3 khóa học mẫu chất lượng cao** (Điện tử CNTT, Toán/Giải tích, LaTeX/AI) qua `/teacher/ai-course` và rà soát bài đầu tiên.
4. [ ] **In Standee Sâu Fein ("Sâu-Đi-Teach")** khớp đúng logo & bảng màu `#003366` / `#0284C7`.
5. [ ] **Quay Video Demo dự phòng 60fps** theo `docs/Kich_Ban_Video_Demo_RoleFlip.md` (có thể dùng `scripts/record-feature-demo.py` hỗ trợ quay màn hình).
6. [ ] **Cài Canva Plugin & xuất Slide Deck** từ `docs/Canva_Slide_Blueprint_RoleFlip_2026.md`.
7. [ ] **Tập duyệt Pitching & Q&A với Mentor Tuấn Phạm** (mỗi thành viên chuẩn bị sẵn câu trả lời cho phần mình phụ trách: Linh - UX/UI, Minh - Voice/AI, Hoàng - Backend/Cloud, Vy - Sư phạm/Rubric).
