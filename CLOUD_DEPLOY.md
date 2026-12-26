# Hướng dẫn Triển khai Toàn diện: Tên miền P.A Việt Nam + Cloudflare (DNS & R2) + Firebase Blaze (App Hosting) + SSO Gmail & HUST thật

Kiến trúc này chạy **100% trên đám mây (serverless)**, chi phí băng thông âm thanh/học liệu từ **Cloudflare R2 = \$0 egress**, dùng **Gemini Flash Free Tier** (`gemini-3.5-flash` High Thinking cho giảng viên + `gemini-3.5-flash-lite` Low Thinking cho sinh viên), tự động đồng bộ cơ sở dữ liệu SQLite lên Cloudflare R2 khi container ngủ đông (`minInstances: 0`), và xác thực **OAuth 2.0 + PKCE thật** với cả **Google (Gmail)** lẫn **Microsoft 365 (`@sis.hust.edu.vn` & `@hust.edu.vn`)**.

Giả sử tên miền bạn mua ở P.A Việt Nam là `soditec.edu.vn` *(hãy thay bằng tên miền thực tế của bạn ở mọi bước dưới đây)*.

---

## Bước 1: Trỏ tên miền P.A Việt Nam sang Cloudflare DNS (Miễn phí)
1. Đăng nhập tài khoản **Cloudflare** (`https://dash.cloudflare.com`) → bấm **Add a domain** → nhập `soditec.edu.vn` → chọn gói **Free** → Cloudflare sẽ cấp cho bạn **2 Nameservers** (dạng `xxx.ns.cloudflare.com` và `yyy.ns.cloudflare.com`).
2. Đăng nhập trang quản trị tên miền **P.A Việt Nam** (`https://access.pavietnam.vn`):
   - Chọn tên miền `soditec.edu.vn` → vào mục **Đổi DNS / Nameservers**.
   - Xoá các Nameserver mặc định của P.A Việt Nam và điền **2 Nameservers của Cloudflare** → Lưu lại *(thường nhận diện sau 5–30 phút)*.

---

## Bước 2: Tạo Cloudflare R2 Bucket lưu Âm thanh VBee, Học liệu & Sao lưu Database (\$0 Egress)
1. Trong **Cloudflare Dashboard → R2 Object Storage** (lần đầu cần kích hoạt R2 miễn phí 10 GB/tháng) → bấm **Create bucket**:
   - Đặt tên bucket: `roleflip-media` → bấm **Create bucket**.
2. Gắn tên miền phụ phát media siêu tốc:
   - Mở bucket `roleflip-media` → sang tab **Settings → Custom Domains → Connect Domain**.
   - Nhập `media.soditec.edu.vn` → bấm **Continue → Connect Domain** *(Cloudflare tự động tạo bản ghi DNS và chứng chỉ HTTPS)*.
3. Tạo khoá kết nối R2 API:
   - Quay lại trang chính **R2 Object Storage → Manage R2 API Tokens** (góc phải) → **Create API token**.
   - **Permissions**: chọn **Object Read & Write**.
   - **Specify bucket(s)**: chọn `Apply to specific buckets only` → `roleflip-media`.
   - Bấm **Create API Token** và lưu lại 4 giá trị sau:
     - `R2_ACCOUNT_ID` *(chuỗi 32 ký tự hiện trên URL R2 hoặc mục Account ID)*
     - `R2_ACCESS_KEY_ID`
     - `R2_SECRET_ACCESS_KEY`
     - `R2_BUCKET_NAME` = `roleflip-media`
     - `R2_PUBLIC_BASE_URL` = `https://media.soditec.edu.vn`

---

## Bước 3: Tạo OAuth 2.0 Thật cho Gmail & SSO Đại học Bách khoa Hà Nội

### 3A. Đăng nhập Gmail thật (Google Cloud Console — Miễn phí)
1. Mở `https://console.cloud.google.com/apis/credentials` *(chọn đúng Google Cloud Project gắn với Firebase của bạn càng tiện)*.
2. Nếu lần đầu tạo: vào **OAuth consent screen** → chọn **External** → điền tên ứng dụng `SoDiTEC RoleFlip`, email hỗ trợ → bấm **Save and Continue** → xuất bản sang **In production** *(để bất kỳ Gmail nào cũng đăng nhập được mà không giới hạn Test users)*.
3. Quay lại **Credentials → + Create Credentials → OAuth client ID** → chọn **Web application**:
   - **Authorized JavaScript origins** (thêm cả 2 để vừa chạy local vừa chạy web thật):
     - `http://127.0.0.1:3167`
     - `https://soditec.edu.vn`
   - **Authorized redirect URIs** (thêm cả 2):
     - `http://127.0.0.1:3167/api/auth/google/callback`
     - `https://soditec.edu.vn/api/auth/google/callback`
4. Bấm **Create** và lưu lại:
   - `GOOGLE_CLIENT_ID`
   - `GOOGLE_CLIENT_SECRET`

### 3B. Đăng nhập SSO Bách khoa thật (`@sis.hust.edu.vn` & `@hust.edu.vn` — Microsoft Entra ID)
Toàn bộ email sinh viên (`@sis.hust.edu.vn`) và giảng viên (`@hust.edu.vn`) Bách khoa chạy trên **Microsoft 365**. Bạn chỉ cần tạo 1 ứng dụng Multitenant miễn phí trên tài khoản Microsoft cá nhân của bạn (không cần xin quyền quản trị CNTT nhà trường):
1. Mở `https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade` (hoặc `portal.azure.com` → tìm **App registrations**) → bấm **+ New registration**.
2. Điền tên: `SoDiTEC RoleFlip HUST SSO`.
3. Mục **Supported account types**: chọn dòng thứ 2 — **Accounts in any organizational directory (Any Microsoft Entra ID tenant - Multitenant)**.
4. Mục **Redirect URI**: chọn nền tảng **Web** và nhập `https://soditec.edu.vn/api/auth/hust/callback` → bấm **Register** *(sau khi tạo xong, vào mục **Authentication** bấm **Add URI** thêm `http://127.0.0.1:3167/api/auth/hust/callback` nếu muốn test cả ở máy tính cá nhân)*.
5. Ở trang **Overview**, chép lại **Application (client) ID** → đó chính là `MICROSOFT_CLIENT_ID`.
6. Vào menu trái **Certificates & secrets → + New client secret** → bấm **Add** → chép ngay cột **Value** *(không phải Secret ID)* → đó chính là `MICROSOFT_CLIENT_SECRET`.

---

## Bước 4: Đưa mã nguồn ZIP lên GitHub & Triển khai Firebase App Hosting (Gói Blaze)

Firebase App Hosting nhận mã nguồn tự động từ 1 kho GitHub riêng tư (Private Repository) để tự build Next.js 15 trên Google Cloud Build:

1. **Đẩy mã nguồn từ file ZIP lên GitHub Private Repo**:
   - Giải nén tệp `RoleFlip-SoDiTEC-Cloud-Deploy.zip` ra một thư mục mới.
   - Tạo 1 repository **Private** mới trên GitHub (ví dụ `soditec-roleflip`).
   - Mở Terminal / PowerShell trong thư mục vừa giải nén và chạy:
     ```powershell
     git init
     git add .
     git commit -m "Initial SoDiTEC RoleFlip cloud release"
     git branch -M main
     git remote add origin https://github.com/<tai-khoan-github>/soditec-roleflip.git
     git push -u origin main
     ```

2. **Tạo Backend trên Firebase App Hosting**:
   - Mở `https://console.firebase.google.com` → chọn Project của bạn (đã bật gói **Blaze** — có hạn mức miễn phí hàng tháng cho Cloud Run/Build).
   - Menu trái chọn **Build → App Hosting → Get started**.
   - Chọn vùng máy chủ gần Việt Nam nhất: **`asia-east1` (Đài Loan)** hoặc **`asia-southeast1` (Singapore)**.
   - Kết nối tài khoản GitHub → chọn repo `soditec-roleflip`, nhánh `main`, thư mục gốc `/` → hoàn tất khởi tạo Backend (ví dụ đặt ID backend là `roleflip-web`).

3. **Nạp các khoá bí mật (Secrets) lên Firebase**:
   - Cài đặt Firebase CLI trên máy tính nếu chưa có (`npm install -g firebase-tools`) rồi đăng nhập (`firebase login`).
   - Chạy lần lượt các lệnh sau (mỗi lệnh sẽ hỏi bạn dán giá trị tương ứng):
     ```powershell
     firebase apphosting:secrets:set ROLEFLIP_COOKIE_SECRET --project <PROJECT_ID>
     firebase apphosting:secrets:set ROLEFLIP_TEACHER_CODE --project <PROJECT_ID>
     firebase apphosting:secrets:set GEMINI_API_KEY --project <PROJECT_ID>
     firebase apphosting:secrets:set VBEE_APP_ID --project <PROJECT_ID>
     firebase apphosting:secrets:set VBEE_API_TOKEN --project <PROJECT_ID>
     firebase apphosting:secrets:set R2_ACCOUNT_ID --project <PROJECT_ID>
     firebase apphosting:secrets:set R2_ACCESS_KEY_ID --project <PROJECT_ID>
     firebase apphosting:secrets:set R2_SECRET_ACCESS_KEY --project <PROJECT_ID>
     firebase apphosting:secrets:set GOOGLE_CLIENT_ID --project <PROJECT_ID>
     firebase apphosting:secrets:set GOOGLE_CLIENT_SECRET --project <PROJECT_ID>
     firebase apphosting:secrets:set MICROSOFT_CLIENT_ID --project <PROJECT_ID>
     firebase apphosting:secrets:set MICROSOFT_CLIENT_SECRET --project <PROJECT_ID>
     ```
     *(Gợi ý: `ROLEFLIP_COOKIE_SECRET` điền 1 chuỗi ngẫu nhiên dài 32+ ký tự; `ROLEFLIP_TEACHER_CODE` điền mã xác thực giảng viên riêng của CLB để cấp quyền khi giảng viên mới đăng ký).*
   - Cấp quyền cho backend đọc các secret vừa tạo:
     ```powershell
     firebase apphosting:secrets:grantaccess ROLEFLIP_COOKIE_SECRET,ROLEFLIP_TEACHER_CODE,GEMINI_API_KEY,VBEE_APP_ID,VBEE_API_TOKEN,R2_ACCOUNT_ID,R2_ACCESS_KEY_ID,R2_SECRET_ACCESS_KEY,GOOGLE_CLIENT_ID,GOOGLE_CLIENT_SECRET,MICROSOFT_CLIENT_ID,MICROSOFT_CLIENT_SECRET --backend roleflip-web --project <PROJECT_ID>
     ```
   - Mở tệp `apphosting.yaml`, **bỏ dấu `#`** ở phần khai báo `secret:` bên dưới, thay `https://<ten-mien-chinh-cua-ban>` bằng `https://soditec.edu.vn` và `https://media.soditec.edu.vn`, sau đó `git commit -am "Enable production secrets"` và `git push` → Firebase App Hosting sẽ tự động build & deploy trong ~2 phút!

---

### Hàng đợi tạo khóa học và GPU giọng Khánh Linh

App Hosting đọc và ghi SQLite tại `ROLEFLIP_R2_DB_KEY` khi `ROLEFLIP_R2_DB_SYNC=1`. Bản demo chạy trên máy dùng SQLite tại máy. Giữ `ROLEFLIP_DB_SNAPSHOT_SECRET` ổn định và riêng với khoá phiên đăng nhập. Khi khởi tạo môi trường mới, chuẩn bị trước một snapshot SQLite hợp lệ đã mã hoá hoặc dùng `ROLEFLIP_R2_DB_ALLOW_EMPTY=1` trong lần khởi tạo đầu tiên. Mỗi ngày có ghi dữ liệu, hệ thống giữ một bản sao mã hoá luân phiên theo ngày UTC (`.backup-0` đến `.backup-6`). Khi cần khôi phục, xác minh nội dung bản sao, giữ lại đối tượng hiện hành và cập nhật có điều kiện theo ETag trước khi khởi động lại backend.

Backend `roleflip` dùng Cloud Tasks để chạy tiếp sau khi trình duyệt đóng. SQLite được sao lưu vào R2 trước khi API xác nhận đã nhận job. Các task gửi lại request cho đến khi job hoàn tất, gặp lỗi cần xử lý hoặc tới bước chờ duyệt. Trong thời gian xử lý, worker gửi yêu cầu giữ GPU hoạt động. Cloud Run có thể scale về 0 sau khi các yêu cầu GPU kết thúc.

1. Bật API và tạo queue tại Singapore. Nếu queue đã tồn tại, dùng `update` với cùng tham số.

   ```powershell
   gcloud services enable cloudtasks.googleapis.com --project roleflip-a4e00
   gcloud tasks queues create roleflip-course-generation --project roleflip-a4e00 --location asia-southeast1 --max-concurrent-dispatches 8 --max-attempts=-1 --min-backoff 2s --max-backoff 10s
   gcloud tasks queues add-iam-policy-binding roleflip-course-generation --project roleflip-a4e00 --location asia-southeast1 --member "serviceAccount:firebase-app-hosting-compute@roleflip-a4e00.iam.gserviceaccount.com" --role roles/cloudtasks.enqueuer
   ```

2. Dùng cùng secret `CUSTOM_TTS_API_KEY` cho App Hosting và GPU. Cấp quyền bằng `firebase apphosting:secrets:grantaccess CUSTOM_TTS_API_KEY --backend roleflip --project roleflip-a4e00` và cấp quyền đọc secret cho service account đang chạy `roleflip-voice`. Đảm bảo mẫu giọng Khánh Linh có trong `voice-models/linh` với `ref_anchor.wav` và `ref_anchor.txt`.
3. Triển khai GPU trước bằng `voice-engine/deploy-cloudrun-gpu.ps1` từ thư mục `voice-engine`. Khi gọi `/v1/tts` với `voice_id: "linh"` và `strict_voice: true`, kiểm tra ba header `X-Fein-Voice-Id: linh`, `X-Fein-Voice-Verification: verified-speaker-v1` và `X-Fein-Device: cuda`. Sau đó triển khai backend `roleflip` với `COURSE_TASKS_QUEUE` trong `apphosting.yaml`. Tăng `CUSTOM_TTS_VERSION` khi thay checkpoint hoặc mẫu giọng.
4. Gửi năm khóa ở chế độ tự động, đợi giao diện xác nhận rồi đóng Edge. Mở lại để kiểm tra tiến độ có tăng và cả năm job đã tạo đủ audio Khánh Linh. Kiểm tra Cloud Run thu gọn sau khi hàng đợi hết việc. Với khóa đã có audio cũ, dùng **Lồng tiếng lại tất cả bài** để giữ nguyên liên kết bài học.

### Ảnh bìa khóa học

`GEMINI_IMAGE_MODEL` bật tạo ảnh khi khóa hoàn tất. App Hosting đặt `GEMINI_IMAGE_VERTEX_PROJECT` để gọi `gemini-3.1-flash-image` (Nano Banana 2) qua endpoint global của Google Cloud. Bật API `aiplatform.googleapis.com`, bảo đảm dự án có thanh toán và cấp `roles/aiplatform.user` cho tài khoản dịch vụ của backend. Mỗi yêu cầu tạo một ảnh 1K. Với môi trường dùng Gemini Developer API, bỏ `GEMINI_IMAGE_VERTEX_PROJECT` và dùng `GEMINI_IMAGE_API_KEY` hoặc `GEMINI_API_KEY`.

Khi ảnh minh họa đã tạo, server ghép logo ở góc phải dưới với Sâu Fein nền trong suốt bên trái và chữ RoleFlip bên phải, lưu WebP lên R2 và cập nhật ảnh bìa ở trang chủ. Nếu Gemini gặp lỗi, khóa học vẫn được lưu và màn hình giảng viên hiện nút **Thử tạo lại ảnh bìa**.

Sau khi lồng tiếng lại khóa cũ, kiểm tra các bài đang phát từ tệp mới và trạng thái đã được đồng bộ lên R2 trước khi dọn các tệp MP3 đã thay thế. Tiến trình lồng tiếng lại ghi các đường dẫn cũ trong `retiredAudioUrls` để đối chiếu với các bài còn tham chiếu đến chúng.

Với lô năm khóa demo, workflow `roleflip-retire-demo-audio` đợi đúng năm Cloud Task này kết thúc. Cloud Run Job cùng tên dùng bản sao SQLite trên R2 để xác minh đủ 176 bài đã xuất bản, từng tệp thay thế có xác nhận giọng Khánh Linh và trả về âm thanh từ R2, và tệp cũ không còn được tham chiếu. `scripts/retire-course-audio.ts` mặc định chỉ kiểm tra. Chỉ chế độ `apply` mới xóa các đối tượng MP3 cũ có trong danh sách lô đã duyệt.

## Bước 5: Gắn Tên miền chính (`soditec.edu.vn`) nối Firebase App Hosting với Cloudflare DNS
1. Trong **Firebase Console → App Hosting → chọn backend `roleflip-web` → tab Settings → Domains → Add custom domain**.
2. Nhập `soditec.edu.vn` → Firebase sẽ hiển thị các bản ghi xác minh (`TXT` và `A` / `CNAME`).
3. Sang **Cloudflare Dashboard → chọn `soditec.edu.vn` → DNS → Records**:
   - Tạo đúng các bản ghi `TXT` và `A` / `CNAME` mà Firebase yêu cầu.
   - **Lưu ý rất quan trọng trên Cloudflare**: Trong lúc chờ Firebase cấp chứng chỉ SSL lần đầu (10–20 phút), hãy để biểu tượng đám mây ở bản ghi `A` / `CNAME` của `soditec.edu.vn` ở chế độ **DNS only (đám mây xám)** để Google Cloud xác thực chứng chỉ SSL ngay lập tức. Sau khi trạng thái trong Firebase báo **Connected (Active)**, bạn có thể giữ nguyên hoặc bật sang Proxied (Full Strict SSL).

---

## Bước 6: Kiểm tra vận hành sau khi lên Web thật
1. Truy cập `https://soditec.edu.vn/login`:
   - Bấm **«Tiếp tục với Google (Gmail thật)»** → chuyển sang `accounts.google.com`, chọn tài khoản Gmail thật và tự động đăng nhập về trang chủ.
   - Bấm **«SSO Đại học Bách khoa Hà Nội»** → chuyển sang `login.microsoftonline.com`, đăng nhập `@sis.hust.edu.vn` (tự nhận diện MSSV + quyền Sinh viên) hoặc `@hust.edu.vn` (quyền Giảng viên).
2. Đăng nhập quyền Giảng viên → vào `https://soditec.edu.vn/teacher/ai-course` tải thử 1 đề cương PDF → kiểm tra duyệt Đề cương (Gate 1), duyệt Kịch bản Bảng trắng (Gate 2) và phát giọng đọc VBee từ `https://media.soditec.edu.vn/...` ở 60fps!
