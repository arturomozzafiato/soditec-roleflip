'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { ArrowRight, RotateCcw, Send } from 'lucide-react';
import FeinCaterpillar from '@/components/FeinCaterpillar';
import { GlassButton } from '@/components/liquid-glass/glass-button';
import { WhiteboardStage, type WhiteboardPlaybackHandle } from '@/components/WhiteboardStage';
import {
  demoBoard,
  demoKeyLine,
  demoModelAnswer,
  demoQuestion,
  demoReply,
  demoSeconds,
  demoTimings,
} from '@/lib/demo-lesson';
import type { FeinCoDrawSketch } from '@/lib/types';
import styles from './demo.module.css';

type Line = { from: 'fein' | 'you'; text: string };

/** Long enough for the learner to see that Fein read the answer first. */
const THINKING_MS = 900;

export default function DemoLesson({ signedIn }: { signedIn: boolean }) {
  const [asked, setAsked] = useState(false);
  const [lines, setLines] = useState<Line[]>([]);
  const [draft, setDraft] = useState('');
  const [thinking, setThinking] = useState(false);
  const [understood, setUnderstood] = useState(false);
  const [mark, setMark] = useState<FeinCoDrawSketch | null>(null);
  const board = useRef<WhiteboardPlaybackHandle>(null);
  const talk = useRef<HTMLElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const reply = useRef<number | undefined>(undefined);
  const attempts = lines.filter((line) => line.from === 'you').length;

  useEffect(() => {
    // The board has no sound, so it may start by itself, unless the reader asked for less movement.
    if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) board.current?.play();
    return () => window.clearTimeout(reply.current);
  }, []);

  function ask() {
    if (asked) return;
    setAsked(true);
    setLines([{ from: 'fein', text: demoQuestion }]);
  }

  function skipToQuestion() {
    board.current?.pause();
    board.current?.seek(demoSeconds);
    ask();
    window.requestAnimationFrame(() => {
      talk.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      input.current?.focus({ preventScroll: true });
    });
  }

  function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const answer = draft.trim();
    if (!answer || thinking) return;
    setLines((before) => [...before, { from: 'you', text: answer }]);
    setDraft('');
    setThinking(true);
    reply.current = window.setTimeout(() => {
      const next = demoReply(answer);
      setThinking(false);
      setLines((before) => [...before, { from: 'fein', text: next.text }]);
      setUnderstood(next.understood);
      if (next.mark) {
        board.current?.pause();
        board.current?.seek(demoSeconds);
        setMark({
          id: 'demo-' + Date.now(),
          trigger: 'mistake',
          title: 'Trung vị là số đứng giữa',
          layout: 'flow',
          steps: [
            { narration: '', action: { type: 'node', text: 'Xếp dãy: 2, 4, 6, 28, 100' } },
            { narration: '', action: { type: 'node', text: 'Đếm vào giữa từ hai đầu' } },
            { narration: '', action: { type: 'node', text: 'Số đứng giữa là trung vị' } },
          ],
          annotations: [{ kind: 'circle', matchText: demoKeyLine, label: 'Fein khoanh dòng này để bạn xem lại' }],
        });
      } else {
        setMark(null);
      }
    }, THINKING_MS);
  }

  function restart() {
    setAsked(false);
    setLines([]);
    setDraft('');
    setUnderstood(false);
    setMark(null);
    board.current?.seek(0);
    board.current?.play();
  }

  return (
    <div className={styles.lesson}>
      <section className={styles.board} aria-label="Bảng giảng">
        <WhiteboardStage
          ref={board}
          audioSrc=""
          script={demoBoard}
          stepTimings={demoTimings}
          duration={demoSeconds}
          title="Trung bình và trung vị"
          compact
          feinSketch={mark}
          onDismissSketch={() => setMark(null)}
          onEnd={ask}
        />
      </section>

      <section className={styles.talk} ref={talk} aria-labelledby="demo-talk">
        <header className={styles.talkHead}>
          <span aria-hidden="true">
            <FeinCaterpillar size={84} mood={thinking ? 'thinking' : 'idle'} />
          </span>
          <div>
            <h2 id="demo-talk">{understood ? 'Fein đã hiểu' : asked ? 'Dạy lại cho Fein' : 'Fein đang xem bảng'}</h2>
            <p>
              {understood
                ? 'Bạn vừa giúp Fein sửa một chỗ hiểu nhầm.'
                : asked
                  ? 'Giải thích bằng lời của bạn.'
                  : 'Xem xong, Fein sẽ hỏi bạn một câu.'}
            </p>
          </div>
        </header>

        <div className={styles.lines} aria-live="polite">
          {lines.map((line, index) => (
            <p key={index} className={line.from === 'fein' ? styles.fein : styles.you}>
              <strong>{line.from === 'fein' ? 'Fein' : 'Bạn'}</strong>
              {line.text}
            </p>
          ))}
          {thinking && <p className={styles.fein}>Fein đang nghĩ…</p>}
        </div>

        {!asked && (
          <GlassButton
            type="button"
            size="lg"
            material="clear"
            className="justify-self-start !text-[#0b3b66]"
            onClick={skipToQuestion}
          >
            Đến câu hỏi luôn
          </GlassButton>
        )}

        {asked && !understood && (
          <form onSubmit={send} className={styles.form}>
            <label htmlFor="demo-answer">Câu trả lời của bạn</label>
            <textarea
              id="demo-answer"
              ref={input}
              rows={3}
              maxLength={600}
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              placeholder="Ví dụ: Trung vị là…"
            />
            <div className={styles.actions}>
              <GlassButton
                type="submit"
                size="lg"
                material="tinted"
                className="bg-[#0b3b66] text-white"
                icon={<Send />}
                disabled={!draft.trim() || thinking}
              >
                Gửi cho Fein
              </GlassButton>
              {attempts >= 2 && !thinking && (
                <button type="button" className={styles.link} onClick={() => setDraft(demoModelAnswer)}>
                  Điền câu trả lời mẫu
                </button>
              )}
            </div>
          </form>
        )}

        {understood && (
          <div className={styles.ending}>
            <p>
              {signedIn
                ? 'Trong bài học thật, Fein nghe được giọng nói và trả lời theo đúng lời bạn.'
                : 'Trong bài học thật, Fein nghe được giọng nói và trả lời theo đúng lời bạn. Tạo tài khoản để học và lưu kết quả.'}
            </p>
            <div className={styles.actions}>
              <GlassButton
                asChild
                size="lg"
                material="tinted"
                className="bg-[#0b3b66] text-white"
                icon={<ArrowRight />}
              >
                {signedIn ? (
                  <Link href="/courses">Chọn khoá học</Link>
                ) : (
                  <Link href="/login?mode=register&next=%2Fcourses">Tạo tài khoản</Link>
                )}
              </GlassButton>
              <button type="button" className={styles.link} onClick={restart}>
                <RotateCcw size={15} aria-hidden="true" /> Làm lại từ đầu
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
