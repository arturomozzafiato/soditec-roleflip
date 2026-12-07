---
name: roleflip-lecture-video
description: >-
  Produce RoleFlip cloud-native 60fps interactive whiteboard lectures: split a syllabus PDF into 20–30
  short lectures (10–15 min each), pause for teacher structure approval, author deep theory + worked
  example whiteboard scripts with free-tier Gemini Flash (High Thinking), pause for teacher transcript
  approval, then synthesize VBee voiceover onto Cloudflare R2 for live 60fps browser whiteboard
  animation and Low-Thinking student Fein checkpoints.
---

# RoleFlip Cloud-Native Interactive Whiteboard Lecture Skill

RoleFlip lectures are **live 60fps interactive vector whiteboards** (`components/WhiteboardStage.tsx`),
never static slide decks and never heavy local FFmpeg frame renders. Everything runs serverlessly on
**Firebase App Hosting (Blaze)** + **Cloudflare R2** (`lib/cloud-storage.ts`, `lib/mp3-utils.ts`).

## 1. 3-Gate Teacher-Guided Pipeline (`/teacher/ai-course`)

1. **Gate 1 — Structure Proposal (`plan_review`)**:
   - Teacher uploads a Syllabus PDF.
   - Gemini Flash with **High Thinking** (`gemini-3.5-flash` with `thinkingLevel: "HIGH"`, cascading across free-tier Flash models `gemini-3.6-flash` / `gemini-3.5-flash-lite` / `gemini-3.8-flash` / `gemini-3-flash-preview`) divides the syllabus into **Chapters** and **20–30 focused Lectures** (10–15 min each).
   - Execution **pauses** so the teacher can rename, reorder, add/delete, or select a subset (e.g. 10 lectures) before approving (`POST /api/teacher/ai-course/<jobId>/approve` with `stage: "plan"`).
2. **Gate 2 — Script & Transcript Authoring (`script_review`) — ZERO VBee Cost Yet**:
   - After structure approval, Gemini Flash (**High Thinking**) writes the full multi-board interactive whiteboard script (`whiteboard.boards[].steps[]`) and Fein checkpoints (`teach`, `trap`, `apply`) for every approved lecture. Student-facing Fein dialogue uses free-tier Gemini Flash (**Low Thinking**, `gemini-3.5-flash-lite` with `thinkingLevel: "LOW"`) for sub-second responses.
   - Execution **pauses** again so the teacher can inspect and edit any spoken line (`narration`) or whiteboard stroke (`action.text`) before approving (`stage: "scripts"`).
3. **Gate 3 — VBee Voiceover + Cloudflare R2 + 60fps Interactive Whiteboard (`voicing` → `completed`)**:
   - Only after transcript approval does `lib/whiteboard-video.ts` call VBee TTS per step (cached by SHA-256 in Cloudflare R2 `tts-cache/`), stitch exact MPEG Layer III frames + breathing pauses in pure TypeScript (`lib/mp3-utils.ts`), upload `<uuid>.mp3` to Cloudflare R2 (`media/`), and assemble the interactive 60fps `Lesson`s (`video.kind = "whiteboard"`).
   - Once reviewed, clicking **Xuất bản lên Trang chủ** publishes the course to `/` (`listPublishedLMSCourses()`), where students enroll, join, and watch.

## 2. Pedagogical Structure Inside Every 10–15 Min Lecture

1. **Hook & Learning Goal** (1 board, `kind: "theory"`): why this concept matters.
2. **Everyday Intuition** (1 board, `kind: "theory"`): concrete analogy before formal notation.
3. **Precise Definition & Notation** (1–2 boards, `kind: "theory"`): concise keywords written on the board; circle key terms in red (`action.type = "circle"`).
4. **Step-by-Step Mechanism / Process / Syntax** (2–3 boards, `kind: "theory"`): explain *why* each step holds using `layout: "flow"` (connected boxes & arrows), `layout: "code"` (live-typed code/LaTeX), or boxed formulas (`style: "formula"`).
5. **Edge Cases & Common Mistakes** (1 board, `kind: "theory"`, `layout: "compare"`): contrast right vs wrong approaches, using `highlight` / `note` sticky callouts.
6. **Worked Examples** (2–3 boards, `kind: "example"`): increasing difficulty, solved step by step from givens → principle → intermediate steps → boxed `style: "result"`.
7. **Summary** (1 board, `kind: "summary"`): concise synthesis + 3–5 Socratic Fein checkpoints anchored to `boardEnds`.

## 3. Interactive Whiteboard Action Vocabulary

Each step pairs `narration` (25–50 spoken Vietnamese words) with **one** live-animated board action:
- `write` (`style`: `heading | bullet | formula | result | plain`, `text` ≤ 60 chars — keywords only, never verbatim transcript!)
- `node` (`layout: "flow"`, sketched box + arrow from previous node, ≤ 32 chars, max 6/board)
- `left` / `right` (`layout: "compare"`, two-column contrast)
- `code` (`layout: "code"`, dark editor with live typing cursor)
- `circle` / `underline` / `highlight` (`target`: 0-based index of an earlier element on the current board)
- `note` (yellow margin callout + arrow pointing to `target`, `text` ≤ 40 chars)
