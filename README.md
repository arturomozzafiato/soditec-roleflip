# SoDiTEC × RoleFlip — Bilingual Socratic Voice & 60fps Interactive Whiteboard LMS

**SoDiTEC × RoleFlip** is a cloud-native AI learning platform built for **SoDiTEC (Student Digital Transformation Club — Hanoi University of Science and Technology / HUST)**. Instead of passive video watching, students learn through **60fps vector-animated whiteboard lectures** paired with **Sâu Fein** — a real-time, lip-syncing bilingual (Vietnamese–English) voice Socratic AI assistant that listens, co-draws on the whiteboard, detects rote memorization, and speaks in a studio-trained custom human voice.

- **Live Reference Deployment**: `https://roleflip.trinhnhatminh.id.vn`
- **Media & Model Weights CDN**: `https://media.trinhnhatminh.id.vn` (Cloudflare R2, `$0` egress)

---

## Table of Contents

1. [What Needs to Be Hosted (System Architecture)](#1-what-needs-to-be-hosted-system-architecture)
2. [How to Interact with Every Feature & Codebase File Map](#2-how-to-interact-with-every-feature--codebase-file-map)
3. [Providers, Exact Plans & Step-by-Step Hosting Guide](#3-providers-exact-plans--step-by-step-hosting-guide)
   - [3.1 P.A Vietnam (Domain Registration)](#31-pa-vietnam--domain-registration)
   - [3.2 Cloudflare (Free DNS, Edge SSL & R2 Object Storage)](#32-cloudflare--free-dns-edge-ssl--r2-object-storage)
   - [3.3 Google Gemini, Google OAuth & Microsoft Entra ID (HUST SSO)](#33-google-gemini-google-oauth--microsoft-entra-id-hust-sso)
   - [3.4 Firebase App Hosting (Main Next.js 15 Web Application)](#34-firebase-app-hosting--main-nextjs-15-web-application)
   - [3.5 Google Cloud Run Serverless GPU (Custom Bilingual Voice Engine)](#35-google-cloud-run-serverless-gpu--custom-bilingual-voice-engine)
4. [Voice Engine Comparison: Commercial VBee API vs. Self-Recorded Custom F5-TTS Model](#4-voice-engine-comparison-commercial-vbee-api-vs-self-recorded-custom-f5-tts-model)
5. [Complete Price & Total Cost of Ownership (USD & VND)](#5-complete-price--total-cost-of-ownership-usd--vnd)
6. [Local Development & Automated Test Suite](#6-local-development--automated-test-suite)

---

## 1. What Needs to Be Hosted (System Architecture)

To run **SoDiTEC × RoleFlip** in production with scale-to-zero cost efficiency, you host **3 cloud components** behind **1 domain** (plus 2 free external APIs):

```
┌────────────────────────────────────────────────────────────────────────────┐
│  1. P.A Vietnam Domain (e.g. soditec.edu.vn / *.id.vn)                     │
│     └── Nameservers pointed to Cloudflare Free DNS & Universal SSL         │
└───────────────────────────────┬──────────────────────────────┬─────────────┘
                                │                              │
        https://your-domain.vn  ▼                              ▼  https://media.your-domain.vn
┌──────────────────────────────────────────────┐  ┌──────────────────────────────────────────┐
│  2. Firebase App Hosting (Blaze Plan)        │  │  3. Cloudflare R2 Bucket (roleflip-media)│
│     Next.js 15.5 + React 19 + node:sqlite    │◄─┤     • Lecture MP3s & sentence TTS cache  │
│     • 2 vCPU, 2 GiB RAM, minInstances = 0    │──►     • 707 WAV studio voice recordings    │
│     • Auto-syncs SQLite DBs to R2 on idle    │  │     • Fine-tuned F5-TTS model weights    │
│     • Real Gmail OAuth + HUST Microsoft SSO  │  │     • Automatic SQLite cloud backups     │
└───────────────┬──────────────────────────────┘  │     • $0.00 egress bandwidth forever     │
                │                                 └────────────────────┬─────────────────────┘
                │ POST /v1/tts (only during active speech synthesis)   │ Pulls weights on cold boot
                ▼                                                      ▼
┌────────────────────────────────────────────────────────────────────────────┐
│  4. Google Cloud Run Serverless GPU (roleflip-voice, asia-southeast1)      │
│     • 1 × NVIDIA L4 GPU (24 GB VRAM), 4 vCPU, 16 GiB RAM, min-instances=0  │
│     • Serves unified 265-epoch Bilingual F5-TTS (Vi + En + STEM Math)      │
│     • Costs $0.00/hour whenever idle; billed per-second only while speaking│
│     (Optional: Can use VBee API or built-in free Vietnamese TTS fallback)  │
└────────────────────────────────────────────────────────────────────────────┘
```

| Component | What Lives Here | Where to Host | Scales to `$0` When Idle? |
| :--- | :--- | :--- | :--- |
| **Web App & API** | Next.js 15 app (`app/`, `components/`, `lib/`), SQLite runtime DB | **Firebase App Hosting** (`asia-southeast1`) | **Yes** (`minInstances: 0`) |
| **Media & DB Backup** | Lecture audio, TTS step cache, 48kHz voice takes, `.safetensors` weights, SQLite snapshots | **Cloudflare R2** (`roleflip-media`) | **Yes** (`10 GB/mo` free + `$0` egress) |
| **Custom Voice GPU** | `voice-engine/` (`Dockerfile`, `server.py`, `text_norm.py`) | **Google Cloud Run GPU** (`nvidia-l4`) | **Yes** (`min-instances: 0`) |
| **Domain & DNS** | Root domain + `media.*` subdomain | **P.A Vietnam** + **Cloudflare Free DNS** | Flat annual domain fee only |
| **LLM & Auth** | Gemini Flash (`3.5-flash` / `3.5-flash-lite`), Gmail OAuth, HUST Microsoft 365 SSO | **Google AI Studio / GCP / Microsoft Entra** | **Yes** (Free tiers) |

---

## 2. How to Interact with Every Feature & Codebase File Map

### 2.1 Global Liquid Glass Sâu Fein Voice Assistant (Every Page)
- **How users interact**:
  - Click the **96×96px Sâu Fein caterpillar** in the bottom-right corner on any page (or the **Fein** pill in the top header).
  - An **Apple Liquid Glass chat dock** opens on the right without blurring the main page, **automatically turns on the user's microphone** with an **ultra-snappy `0.5s` end-of-speech pause detector**, lets learners **pick among 4 distinct Fein voices** (`Nhật Minh`, `Khánh Linh`, `Huy Hoàng`, `Minh Vy`), and renders a **large 164px live-animated Fein stage** directly above the message input box.
  - Ultra-low-latency voice turnaround: `0.5s` silence endpointing → Gemini `3.5-flash-lite` (`thinkingLevel: "MINIMAL"`) → Prosody-preserving full-sentence streaming (never chopping mid-sentence commas) → Server-side Sentence-1 GPU pre-warming on NVIDIA L4 (`bfloat16` Tensor Cores, `nfe_step=22` Sway Sampling) + pre-decoded Sentence-2 gapless playback.
  - As Fein speaks, a 60fps Web Audio 4-band FFT formant analyzer drives **12 Vietnamese viseme mouth groups × 12 openness levels (`144` sprites)** so Fein visibly lip-syncs (`mấp máy môi`) face-to-face with the learner.
- **Key files**:
  - `components/FeinGlobalAssistant.tsx`, `components/learner/useSpeech.ts` — Global Liquid Glass dock & classroom `0.5s` auto-mic speech recognition, 4-voice picker, and gapless pre-buffered audio playback.
  - `lib/fein-voice-profiles.ts`, `lib/fein-voices.ts`, `app/api/fein/voices/route.ts` — Registry of the 4 official SoDiTEC team Fein voice profiles (`minh`, `linh`, `hoang`, `vy`).
  - `components/FeinCaterpillar.tsx` — 60fps Web Audio FFT formant lip-sync engine + `<FeinLiveStage />` centerpiece component.
  - `public/fein-avatar/mouths/` & `public/fein-avatar/layers/` — 144 Vietnamese viseme sprites and layered mascot rig.
  - `app/api/fein/global/route.ts`, `app/api/fein/global/tts/route.ts`, `lib/fein-global-ticket.ts` — `MINIMAL`-thinking Gemini response + signed HMAC audio ticket + voice-keyed Sentence-1 GPU pre-warming.

### 2.2 Autonomous & 3-Gate AI Syllabus-to-Whiteboard Course Studio
- **How teachers interact**:
  - Sign in as a Lecturer (`@hust.edu.vn` SSO or Teacher Code) and open **`/teacher/ai-course`**.
  - Upload any university **Syllabus PDF** (up to 20 MB / 150 pages), optionally set course title/code (e.g., `MI1144E`) and target lecture count (`20–30` lectures).
  - **Autonomous Mode (Default ON)**: Leave **Autonomous** checked (and optionally check **Auto-Publish**). The server runs end-to-end without requiring you to sit at the computer — extracting the PDF, designing chapters & lectures, authoring multi-board scripts with visual diagrams/graphs, synthesizing GPU voiceover onto Cloudflare R2, and assembling the LMS course.
  - **Manual 3-Gate Mode (Uncheck Autonomous)**: Pauses at **Gate 1 (`plan_review`)** so you can add/reorder/toggle lectures, and pauses at **Gate 2 (`script_review`)** so you can inspect transcripts before **Gate 3 (`voicing`)**.
- **Key files**:
  - `components/lms/AiCourseStudioClient.tsx` — Autonomous toggle, live progress bar, Cloud Run worker-slice driver, Gate 1 & Gate 2 editors.
  - `lib/course-generator.ts` — Gemini Flash (High Thinking) blueprint & dual-pass Theory + Worked Examples script author, non-empty board sanitizer (`sanitizeBoards`), and resumable job runner.
  - `lib/whiteboard-video.ts` — Single-format MPEG frame stitcher + SHA-256 spoken-sentence R2 TTS cache (`getCachedStepTts`) so unchanged sentences never re-bill GPU time.
  - `app/api/teacher/ai-course/route.ts` & `app/api/teacher/ai-course/[jobId]/work/route.ts` — Upload endpoint and 40s unthrottled Cloud Run worker slice.

### 2.3 60fps Vector Interactive Whiteboard, Graphs, Illustrations & Socratic Checkpoints
- **How students interact**:
  - Open **`/courses`**, enroll in a course, and launch any lecture at **`/learn/[id]`**.
  - Watch the lecturer draw stroke-by-stroke at 60fps in sync with voiceover. **Click any drawn line or formula on the whiteboard** to seek the audio straight to that moment.
  - Supported visual layouts go far beyond plain text:
    - `illustration`: Draws **wheeled shopping carts (`cart`)**, **woven fruit baskets (`basket`)**, **Venn diagrams (`venn`)**, side-by-side **Domain → Codomain mapping ovals**, and **16 vector objects** (`apple`, `orange`, `banana`, `grape`, `book`, `cube`, `coin`, `flask`, etc., with red `✗` exclusion badges for `∉` outside elements).
    - `graph`: Plots 2D `Oxy` coordinate axes with tick marks, smooth math curves (`ax + b`, `x²`, `x³`, `sin`, `cos`, `exp`, `log`, `√x`, `1/x`, Gaussian bell), dashed point projections, vectors, and bar charts.
    - `diagram_graph`: Draws adaptive elliptical vertex-edge trees and network graphs with zero text overflow.
    - `flow`, `compare`, `code`, `notes`: Adaptive bounding boxes, side-by-side comparisons, dark-mode syntax blocks, and red-pen `circle` / `underline` / `highlight` annotations.
  - At **Checkpoints (`teach`, `trap`, `apply`)** or anytime the student clicks **Hỏi Fein**, Fein opens with the large live lip-syncing stage above the answer box:
    - Detects **rote copying** (high verbatim overlap with the transcript) and asks the student to rephrase in their own words with an original example.
    - Sketches auxiliary **Red-Marker Co-Drawings** directly onto the whiteboard (`FeinCoDrawBoard`) when a student makes a conceptual mistake.
    - Suggests **Cross-Course Prerequisite Jump Links** if a foundational gap is detected.
- **Key files**:
  - `components/WhiteboardStage.tsx` — 60fps SVG timeline compiler, calibrated Vietnamese/Math glyph metrics (`fitBoxText`), safe SVG `clipPath`/`textLength` bounds, and `<FeinCoDrawBoard />`.
  - `lib/whiteboard-drawings.ts` — Pure-TS vector compiler for carts, baskets, Venn sets, 16 icons, `Oxy` function curves, bars, and vertex-edge graphs (`fitVisualText`).
  - `lib/math-format.ts` — LaTeX-to-Unicode whiteboard typography converter (`\cup -> ∪`, `x_1 -> x₁`, `A^{-1} -> A⁻¹`).
  - `components/learner/StudyLesson.tsx`, `CheckpointConversation.tsx`, `FeinHelp.tsx`, `useSpeech.ts` — Learner classroom UI, voice/dictation/chat modes, and MCQ/open-ended Socratic loop.
  - `lib/fein.ts`, `lib/fein-codraw.ts`, `lib/knowledge-graph.ts` — Socratic rubric evaluator (Gemini Flash-Lite Low Thinking), co-drawing generator, and prerequisite graph.

### 2.4 Full Post-Generation & Post-Publish Editing
- **How teachers interact**:
  - Open **`/teacher`** or click **"Chỉnh sửa toàn diện"** on any lesson inside **`/teacher/ai-course`** (works even on **already-published** Autonomous courses).
  - At **`/teacher/edit/[id]`**, edit lesson metadata, add/remove/reorder whiteboard boards, change layout types (`illustration`, `graph`, `diagram_graph`, `flow`, `notes`), pick container/icon/curve types, edit narration lines and checkpoints, and click **Regenerate Video/Audio** — only modified sentences hit the GPU while unchanged sentences reuse Cloudflare R2 cache in milliseconds.
- **Key files**:
  - `components/Editor.tsx` — Full board-by-board visual whiteboard, transcript, and checkpoint editor.
  - `app/teacher/edit/[id]/page.tsx`, `app/api/teacher/lessons/[id]/route.ts`, `app/api/teacher/lessons/[id]/regenerate-video/route.ts`, `lib/store.ts` (`saveTeacherEditedLesson`).

### 2.5 4 Isolated Admin AI Voice Recording Studios & Multi-Voice GPU Engine
- **How the 4 admins interact**:
  - Navigate to **`/teacher/voice-studio`**. Regular students and regular lecturers are blocked (`403`) by `<AdminGate />`.
  - Sign in via any of the **4 team members' Gmail accounts** or enter their individual server-verified **Admin Code** (stored exclusively as SHA-256 hashes in `lib/auth.ts`) to open their personal Voice Studio (`minh`, `linh`, `hoang`, or `vy`).
  - Each of the 4 admins gets an **isolated Voice Studio, independent dataset, and separate Cloudflare R2 prefix** (`voice-dataset/` for `minh`; `voice-datasets/{linh,hoang,vy}/` and `voice-models/{linh,hoang,vy}/` for the 3 teammates).
  - Plug in a USB condenser/dynamic mic (e.g., **Maono PD200X** — auto-detected by `classifyMicrophoneLabel`). Record across 5 phonetic & bilingual STEM categories (including the 15-minute **Special Notation** section for numbers `1000`, course codes `MI1144E`, and math formulas).
  - Press **`Space`** to start/stop recording, **`B`** to instantly reset the timer to `0.0s` and re-record the current prompt, or click **Kích hoạt giọng Fein** on any clean take to publish `ref_anchor.wav` + `ref_anchor.txt` and hot-reload that speaker's voice on the live Cloud Run L4 GPU immediately.
  - Run `voice-engine/train_v3.py` / `voice-engine/train_v4_multispeaker.py` (or open `voice-engine/RoleFlip_Train_Bilingual_Voice_A100.ipynb` on an A100 GPU) to fine-tune the unified multi-speaker bilingual checkpoint onto R2.
- **Key files**:
  - `components/AdminGate.tsx`, `app/api/admin/auth/route.ts`, `lib/auth.ts` (`requireAdmin`, `matchAdminProfileByCode`), `lib/fein-voice-profiles.ts` — 4-Admin SHA-256 authentication & email-to-studio mapping.
  - `components/lms/VoiceStudioClient.tsx`, `lib/voice-dsp.ts`, `lib/voice-dataset-prompts.ts`, `lib/voice-studio-store.ts` — 4-profile isolated 48kHz Web Audio DSP recorder, R2 dataset manager, and 1-click live Fein voice anchor publisher.
  - `lib/speech-verbalizer.ts`, `lib/vbee-pronunciation.ts`, `voice-engine/text_norm.py` — Bilingual STEM & Vietnamese math verbalizer (`SoDiTEC × RoleFlip -> sô đi tếch kết hợp cùng role flip`, `ax + b -> a ích cộng bê`, `X1, X2 / x₁, x₂ -> ích một, ích hai`, `a₁₁ -> a một một`, `MI1144E -> em ai một một bốn bốn i`).
  - `voice-engine/server.py`, `voice-engine/Dockerfile`, `voice-engine/deploy-cloudrun-gpu.ps1`, `voice-engine/train_v3.py`, `voice-engine/train_v4_multispeaker.py` — `v7` `bfloat16` Tensor Core (FP32 Vocos ISTFT) 4-voice FastAPI GPU inference server & multi-speaker training pipeline.

### 2.6 Roles, SSO Authentication & Mastery Reports
- **3 Roles**:
  - `student`: Default via Gmail, Email/Password, or `@sis.hust.edu.vn` Microsoft SSO (auto-extracts HUST student ID / MSSV, e.g., `minh.tn2614819@sis.hust.edu.vn -> 202614819`). Accesses `/courses`, `/learn/[id]`, `/my-reports`.
  - `teacher`: Granted automatically to verified `@hust.edu.vn` staff Microsoft SSO, allowlisted `ROLEFLIP_STAFF_EMAILS`, or via `ROLEFLIP_TEACHER_CODE`. Accesses `/teacher`, `/teacher/ai-course`, `/teacher/studio`, `/teacher/instructor`, `/teacher/reports/[id]`, `/teacher/edit/[id]`.
  - `admin`: Unlocked exclusively via `ROLEFLIP_ADMIN_CODE`. Grants all `teacher` permissions **plus** exclusive access to `/teacher/voice-studio` and `/api/teacher/voice-studio/*`.
- **Key files**: `lib/users.ts`, `lib/oauth.ts`, `lib/auth.ts`, `components/AuthForm.tsx`, `app/my-reports/page.tsx`, `app/teacher/page.tsx`.

---

## 3. Providers, Exact Plans & Step-by-Step Hosting Guide

### 3.1 P.A Vietnam — Domain Registration
- **Website**: `https://www.pavietnam.vn` / Manage at `https://access.pavietnam.vn`
- **Which plan to buy**: **Domain Registration ONLY** (do **NOT** buy P.A Vietnam shared cPanel/Linux web hosting or email hosting — all compute and SSL are handled by Firebase + Cloudflare).
  - **Option 1 (`.id.vn` Youth Program)**: **0 VND for 2 years** for Vietnamese citizens aged 18–23 (~`130,000–150,000 VND/year` renewal afterward).
  - **Option 2 (`.edu.vn` or `.vn` Organization/Club Domain)**: ~`450,000–750,000 VND` Year 1 (~`350,000–480,000 VND/year` renewal).
- **Setup**:
  1. Register your domain (e.g., `soditec.edu.vn`) at P.A Vietnam.
  2. Open `https://access.pavietnam.vn` → **Quản lý tên miền** → **Đổi Nameservers** and replace P.A Vietnam's default nameservers with the 2 Cloudflare nameservers from Step 3.2.

### 3.2 Cloudflare — Free DNS, Edge SSL & R2 Object Storage
- **Website**: `https://dash.cloudflare.com`
- **Which plans to choose**:
  1. **Cloudflare Website / DNS Plan**: **Free Plan (`$0/month`)**.
  2. **Cloudflare R2 Plan**: **R2 Pay-As-You-Go (`$0/month` within the perpetual 10 GB/month Free Tier; `$0.00` egress bandwidth)**. *(Requires adding a Visa/Mastercard on file to enable R2, but charges `$0.00` under 10 GB storage / 1M writes / 10M reads per month).*
- **Setup**:
  1. **Add Domain**: Click **Add a domain** → enter `soditec.edu.vn` → select **Free** → copy the 2 assigned `*.ns.cloudflare.com` nameservers into P.A Vietnam.
  2. **Create R2 Bucket**: Go to **R2 Object Storage → Create bucket** → name it **`roleflip-media`** (Location hint: Asia-Pacific `APAC`).
  3. **Attach Public Media Subdomain**: Inside `roleflip-media` → **Settings → Custom Domains → Connect Domain** → enter **`media.soditec.edu.vn`**. Cloudflare automatically creates the DNS record and HTTPS certificate.
  4. **Create R2 API Token**: Go to **R2 Object Storage → Manage R2 API Tokens → Create API token** → Permission: **Object Read & Write** scoped to `roleflip-media`. Save:
     - `R2_ACCOUNT_ID`
     - `R2_ACCESS_KEY_ID`
     - `R2_SECRET_ACCESS_KEY`
     - `R2_BUCKET_NAME=roleflip-media`
     - `R2_PUBLIC_BASE_URL=https://media.soditec.edu.vn`

### 3.3 Google Gemini, Google OAuth & Microsoft Entra ID (HUST SSO)
- **Plans**:
  - **Google AI Studio (`https://aistudio.google.com/apikey`)**: **Free Tier (`$0/month`)** for development/club cohorts, or **Tier 1 Pay-As-You-Go** (`~$1–$4/month` at university scale). Create one API key → `GEMINI_API_KEY`.
  - **Google Cloud OAuth 2.0 (`https://console.cloud.google.com/apis/credentials`) — Free (`$0`)**:
    - Configure **OAuth consent screen** (External → Publish **In production**).
    - Create **OAuth client ID (Web application)** with Authorized Origin `https://soditec.edu.vn` (plus `http://127.0.0.1:3167` for local dev) and Redirect URI `https://soditec.edu.vn/api/auth/google/callback`. Save `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.
  - **Microsoft Entra ID (`https://entra.microsoft.com` → App registrations) — Free (`$0`)**:
    - Click **+ New registration** → Name: `SoDiTEC RoleFlip HUST SSO`.
    - Supported account types: **Accounts in any organizational directory (Any Microsoft Entra ID tenant - Multitenant)** *(allows `@sis.hust.edu.vn` and `@hust.edu.vn` Microsoft 365 accounts to authenticate without needing HUST IT tenant admin approval)*.
    - Web Redirect URI: `https://soditec.edu.vn/api/auth/hust/callback`.
    - Save **Application (client) ID** as `MICROSOFT_CLIENT_ID`, and create a client secret under **Certificates & secrets** as `MICROSOFT_CLIENT_SECRET`.

### 3.4 Firebase App Hosting — Main Next.js 15 Web Application
- **Website**: `https://console.firebase.google.com`
- **Which plan to choose**: **Firebase Blaze Plan (Pay-As-You-Go)** — required for App Hosting & Secret Manager, includes Google Cloud Run's monthly Always-Free tier (`2M requests`, `180,000 vCPU-sec`, `360,000 GiB-sec` free every month).
- **Setup**:
  1. Create a Firebase project (or use an existing Blaze project) and update `.firebaserc` with your project ID.
  2. Go to **Build → App Hosting → Get started**:
     - Region: **`asia-southeast1` (Singapore)** (lowest latency to Vietnam).
     - Connect this **GitHub repository** (`main` branch, root directory `/`), and set backend ID to `roleflip`.
  3. Edit `apphosting.yaml` to set `PUBLIC_ORIGIN` (`https://soditec.edu.vn`), `R2_PUBLIC_BASE_URL` (`https://media.soditec.edu.vn`), `R2_ACCOUNT_ID`, and `CUSTOM_TTS_URL` (from Step 3.5, or remove `CUSTOM_TTS_URL` if using VBee).
  4. Store secrets securely in Google Cloud Secret Manager via Firebase CLI (`npm i -g firebase-tools`):
     ```powershell
     firebase login
     firebase apphosting:secrets:set ROLEFLIP_COOKIE_SECRET --project <YOUR_FIREBASE_PROJECT_ID>
     firebase apphosting:secrets:set ROLEFLIP_TEACHER_CODE  --project <YOUR_FIREBASE_PROJECT_ID>
     firebase apphosting:secrets:set ROLEFLIP_ADMIN_CODE    --project <YOUR_FIREBASE_PROJECT_ID>
     firebase apphosting:secrets:set GEMINI_API_KEY         --project <YOUR_FIREBASE_PROJECT_ID>
     firebase apphosting:secrets:set R2_ACCESS_KEY_ID       --project <YOUR_FIREBASE_PROJECT_ID>
     firebase apphosting:secrets:set R2_SECRET_ACCESS_KEY   --project <YOUR_FIREBASE_PROJECT_ID>
     firebase apphosting:secrets:set GOOGLE_CLIENT_ID       --project <YOUR_FIREBASE_PROJECT_ID>
     firebase apphosting:secrets:set GOOGLE_CLIENT_SECRET   --project <YOUR_FIREBASE_PROJECT_ID>
     firebase apphosting:secrets:set MICROSOFT_CLIENT_ID    --project <YOUR_FIREBASE_PROJECT_ID>
     firebase apphosting:secrets:set MICROSOFT_CLIENT_SECRET --project <YOUR_FIREBASE_PROJECT_ID>
     ```
     *(If using VBee instead of the Custom GPU Voice Engine, also set `VBEE_APP_ID` and `VBEE_API_TOKEN`).*
  5. Grant your App Hosting backend access to those secrets:
     ```powershell
     firebase apphosting:secrets:grantaccess ROLEFLIP_COOKIE_SECRET,ROLEFLIP_TEACHER_CODE,ROLEFLIP_ADMIN_CODE,GEMINI_API_KEY,R2_ACCESS_KEY_ID,R2_SECRET_ACCESS_KEY,GOOGLE_CLIENT_ID,GOOGLE_CLIENT_SECRET,MICROSOFT_CLIENT_ID,MICROSOFT_CLIENT_SECRET --backend roleflip --project <YOUR_FIREBASE_PROJECT_ID>
     ```
  6. Push to GitHub `main` (or run `npx firebase-tools deploy --only apphosting --project <YOUR_FIREBASE_PROJECT_ID>`).
  7. Attach your custom domain under **Firebase Console → App Hosting → Settings → Domains → Add custom domain** (`soditec.edu.vn`) and copy the `TXT` + `A`/`CNAME` records into **Cloudflare DNS** *(keep the Cloudflare cloud icon set to **DNS only / Grey cloud** while Firebase provisions the SSL certificate for ~10–15 minutes)*.

### 3.5 Google Cloud Run Serverless GPU — Custom Bilingual Voice Engine
*(Skip this section only if you choose Option A: Commercial VBee API).*
- **Plan**: Runs inside the **same GCP / Firebase Blaze project** using **Cloud Run Serverless GPU (`1 × nvidia-l4`, `min-instances=0`)**.
- **Setup**:
  1. Ensure your trained voice files (`model_ema.safetensors`, `vocab.txt`, `ref_anchor.wav`, `ref_anchor.txt`) are uploaded to `r2://roleflip-media/voice-model/` (publicly readable at `https://media.soditec.edu.vn/voice-model/...`).
  2. From PowerShell inside `voice-engine/`, run:
     ```powershell
     cd voice-engine
     .\deploy-cloudrun-gpu.ps1 -ProjectId "<YOUR_FIREBASE_PROJECT_ID>" -Region "asia-southeast1" -ServiceName "roleflip-voice" -ApiKey "<OPTIONAL_SHARED_SECRET>"
     ```
  3. Copy the printed Cloud Run URL (e.g., `https://roleflip-voice-xxxx-as.a.run.app`) into `CUSTOM_TTS_URL` in `apphosting.yaml`.

---

## 4. Voice Engine Comparison: Commercial VBee API vs. Self-Recorded Custom F5-TTS Model

RoleFlip supports **both** voice engines out of the box (`lib/vbee.ts` automatically routes to `CUSTOM_TTS_URL` when configured, falls back to `VBEE_API_TOKEN` if set, and has a zero-key cloud Vietnamese TTS safety net so lectures are never mute). Here is how they compare in real production:

| Dimension | Option A: Commercial VBee TTS API (`api.vbee.vn`) | Option B: Self-Recorded Custom F5-TTS Bilingual GPU (`voice-engine/`) |
| :--- | :--- | :--- |
| **Voice Identity & Brand** | Stock commercial Vietnamese voices (e.g., *Ngọc Huyền*, *Lan Trinh*). Cannot clone your club mascot or lecturer's real voice without an enterprise contract. | **100% your own real voice** (trained on `697` Maono PD200X studio clips = `89.19 min` over `265` epochs). Sâu Fein and every whiteboard lecture speak with SoDiTEC's signature human voice. |
| **Bilingual Vi–En Code-Switching** | **Weak on English terms** — requires force-converting every English CS/Math term into hyphenated Vietnamese phonetics (`"đai-na-mích pờ-rô-gờ-ram-minh"`, `"đốc-kiu-mần"`), which sounds unnatural to university STEM students. | **Native Bilingual Vi + En** — speaks warm Vietnamese and crisp native English terms (`"Dynamic Programming"`, `"Eigenvalue"`, `"Bijection"`, `"Time Complexity"`) seamlessly in the same sentence. |
| **STEM Math, Course Codes & Numbers** | Struggles with raw formulas unless heavily pre-converted. | Dedicated STEM verbalizer (`speech-verbalizer.ts` + `text_norm.py`) + 15-min recorded notation dataset reads `ax + b` as *"a ích cộng bê"*, `f(x₁) = f(x₂)` as *"ép ích một bằng ép ích hai"*, `a₁₁` as *"a một một"*, and `MI1144E` as *"em ai một một bốn bốn i"*. |
| **Character Quotas vs. Autonomous 25-Lecture Courses** | **Strict monthly character caps**. One 20-lecture Autonomous course (~70 steps/lecture × ~180 chars ≈ **250,000 chars**) exhausts a starter VBee plan in 1–2 courses (`Insufficient credits`), expiring unused chars monthly. | **Unlimited characters (zero quota walls)**. Generate 10 or 50 courses anytime; SHA-256 R2 step caching ensures unchanged sentences cost `$0` on edits. |
| **Latency & Cold Start** | **0s cold start** (always-on SaaS API, ~`0.4–0.8s` response). | **~18–25s cold start** only after long idle (`min-instances=0`), masked by automatic `/api/tts/warmup` ping on page load; **~0.5–0.9s** per warm clause (`nfe_step=28–32`, 192kbps studio MP3). |
| **Setup & Maintenance Effort** | **5 minutes** (paste `VBEE_APP_ID` + `VBEE_API_TOKEN`, zero GPU setup). | **~1.5 hours one-time voice recording** in `/teacher/voice-studio` + **~1 hour one-time A100 training** (`~$3–$4` one-time compute). |
| **Cost for 1 Full 20-Lecture Course (~250k chars)** | **~`125,000 – 200,000 VND`** (`~$5.00 – $8.00` of character quota). | **~`9,000 – 10,500 VND`** (`~$0.35 – $0.42` for ~22 mins of Cloud Run L4 GPU time), then `$0` forever from R2! |
| **Cost for 1,000 Live Student Fein Voice Replies** | **~`60,000 – 100,000 VND`** (`~$2.40 – $4.00` of character quota). | **~`8,000 VND`** (`~$0.32` for ~20 mins of active L4 GPU time). |

> **Recommendation for SoDiTEC**: Use **Option B (Self-Recorded Custom F5-TTS on Serverless Cloud Run L4 GPU)** as your primary engine — it is **~75–85% cheaper**, has **no character caps**, speaks **authentic bilingual Vietnamese–English STEM terminology**, and gives Sâu Fein a unique recognizable voice that no commercial API can replicate.

---

## 5. Complete Price & Total Cost of Ownership (USD & VND)

*(Exchange rate reference: `1 USD ≈ 25,400 VND`)*.

### 5.1 One-Time Setup Costs

| Item | Plan / Choice | Cost (USD) | Cost (VND) | Notes |
| :--- | :--- | :--- | :--- | :--- |
| **Domain Name (P.A Vietnam)** | `.id.vn` (Youth 18–23 promo, 2 yrs) *or* `.edu.vn` / `.vn` | `$0.00` *(or `$18–$30`)* | `0 ₫` *(hoặc `450k–750k ₫`)* | `.id.vn` is free for first 2 years; `.vn`/`.edu.vn` paid annually |
| **One-Time Voice Model Training** | ~1 hr NVIDIA A100 80GB (Colab Pro / RunPod) for 265 epochs | `$0.00 – $4.00` | `0 ₫ – 100,000 ₫` | **Already completed** (`v3-unified-265ep` weights ready on R2!) |
| **Cloudflare + Firebase + OAuth Setup** | Cloudflare Free + Firebase Blaze activation | `$0.00` | `0 ₫` | Requires Visa/Mastercard for verification only |
| **TOTAL ONE-TIME SETUP** | **With `.id.vn` (or `.edu.vn`/`.vn`)** | **`$0 – $4`** *(or `$18–$34`)* | **`0 ₫ – 100,000 ₫`** *(hoặc `450k–850k ₫`)* | Ready for production immediately |

---

### 5.2 Monthly Operating Cost Breakdown (3 Real-World Scenarios)

#### Scenario A — Club Showcase / Light Semester Traffic
*`< 50` active students, `1` new 20-lecture AI course generated/month, `~500` live spoken Fein turns/month, Self-Recorded GPU Model + `.id.vn` domain.*

| Service | Plan Used | Monthly USD | Monthly VND | Why |
| :--- | :--- | :--- | :--- | :--- |
| **P.A Vietnam Domain** | `.id.vn` (Years 1–2 free; Year 3+ `~12,000 ₫/mo`) | `$0.00` | `0 ₫` | Free first 2 years |
| **Cloudflare DNS + SSL** | Cloudflare Free | `$0.00` | `0 ₫` | 100% free |
| **Cloudflare R2 Storage & CDN** | R2 Free Tier (`< 10 GB` stored, `$0` egress) | `$0.00` | `0 ₫` | Fits completely inside 10 GB free tier |
| **Firebase App Hosting** | Blaze Always-Free Tier (`minInstances: 0`) | `$0.00` | `0 ₫` | Fits inside 2M free requests & free CPU/RAM seconds |
| **Gemini 3.5 Flash / Flash-Lite** | Google AI Studio Free Tier | `$0.00` | `0 ₫` | `$0` within free rate limits |
| **Cloud Run L4 GPU (`roleflip-voice`)** | Scale-to-zero (`~35` active GPU mins/month @ `~$0.96/hr`) | `~$0.56` | `~14,500 ₫` | `$0/hr` when idle; billed per-second only when speaking |
| **TOTAL (Scenario A)** | **All-in Monthly Total** | **`~$0.56 – $1.50 / mo`** | **`~15,000 – 38,000 ₫ / tháng`** | Less than the price of a cup of iced tea! |

---

#### Scenario B — Full Active University Club / Department Production *(Recommended)*
*`200 – 500` active students, `4` new 20-lecture Autonomous courses generated/month (80 new lectures), `~5,000` live spoken Fein turns/month, unlimited student video replays, Self-Recorded GPU Model.*

| Service | Plan Used | Monthly USD | Monthly VND | Why |
| :--- | :--- | :--- | :--- | :--- |
| **P.A Vietnam Domain** | Amortized annual renewal (`.id.vn` or `.vn`/`.edu.vn`) | `$0.50 – $1.60` | `13,000 – 40,000 ₫` | Annual domain fee ÷ 12 months |
| **Cloudflare DNS + R2 CDN** | Free DNS + R2 (`~15 GB` audio/weights, **unlimited `$0` egress**) | `~$0.08` | `~2,000 ₫` | First 10 GB free; 5 extra GB × `$0.015/GB` = `$0.075` |
| **Firebase App Hosting** | Blaze (`2 vCPU, 2 GiB, minInstances: 0`) | `$0.50 – $2.00` | `13,000 – 50,000 ₫` | Most traffic covered by monthly free tier |
| **Gemini Flash + Flash-Lite** | Free Tier / Pay-As-You-Go Tier 1 | `$0.00 – $1.50` | `0 – 38,000 ₫` | High Thinking only during course authoring; Low Thinking for chat |
| **Cloud Run L4 GPU (`roleflip-voice`)** | Scale-to-zero (`~3.2` active GPU hours/month @ `~$0.96/hr`) | `~$3.10` | `~79,000 ₫` | 4 courses (`~1.5h` GPU) + 5,000 live Fein replies (`~1.7h` GPU) |
| **Google & HUST Microsoft SSO** | Google OAuth + Entra ID Multitenant | `$0.00` | `0 ₫` | 100% free |
| **TOTAL (Scenario B — Self-Recorded)** | **All-in Monthly Total** | **`~$4.20 – $8.30 / mo`** | **`~107,000 – 210,000 ₫ / tháng`** | Full production for 200–500 students! |

---

#### Scenario C — Same Active Production Using Commercial VBee Subscription Instead
*Identical `200 – 500` student workload (`~1.5M – 2M` TTS characters/month for 4 full courses + 5,000 live Fein turns), replacing Cloud Run GPU with commercial VBee API packages.*

| Service | Plan Used | Monthly USD | Monthly VND |
| :--- | :--- | :--- | :--- |
| **Domain + Cloudflare + Firebase + Gemini** | Same infrastructure as Scenario B | `$1.10 – $5.20` | `28,000 – 130,000 ₫` |
| **VBee Commercial TTS API** | Paid Studio/API Character Plans (`1.5M – 2M` chars/month) | `$19.50 – $39.00` | `499,000 – 990,000 ₫` |
| **TOTAL (Scenario C — VBee API)** | **All-in Monthly Total** | **`~$20.60 – $44.20 / mo`** | **`~527,000 – 1,120,000 ₫ / tháng`** |

> **Bottom-Line Price Summary**:
> - **Light / Club Demo Mode**: **`~$0.56 – $1.50 / month` (`~15,000 – 38,000 VND / tháng`)**
> - **Full 200–500 Student Production (Self-Recorded Custom Voice GPU)**: **`~$4.20 – $8.30 / month` (`~107,000 – 210,000 VND / tháng`)**
> - **Full 200–500 Student Production (Commercial VBee API)**: **`~$20.60 – $44.20 / month` (`~527,000 – 1,120,000 VND / tháng`)**

---

## 6. Local Development & Automated Test Suite

### Prerequisites
- **Node.js `>= 22.13.0`** (uses built-in `node:sqlite` — zero native C++ build dependencies required!)
- Copy `.env.example` to `.env.local` and fill in `GEMINI_API_KEY` (and optional R2 / Custom TTS / OAuth keys; RoleFlip also works offline out of the box with local fallbacks).

### Commands
```powershell
# Install dependencies
npm install

# Start local RoleFlip server on http://127.0.0.1:3167
npm run demo

# Print local generated teacher access code
npm run teacher:code

# Run full TypeScript typecheck
npm run typecheck

# Run all 57 automated unit & integration tests (Auth, SSO, R2/MP3, Autonomous AI Pipeline, Whiteboard Vector Engine, Bilingual STEM Speech Verbalizer)
npm test

# Production build verification
npm run build
```

---

*Built with care for **SoDiTEC (CLB Sinh viên Chuyển đổi số Bách Khoa)** × **RoleFlip**.*
