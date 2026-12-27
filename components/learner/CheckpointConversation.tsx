'use client';

import { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  Check,
  CheckCircle2,
  ListChecks,
  Maximize2,
  MessageCircle,
  Mic,
  Minimize2,
  Send,
  Volume2,
} from 'lucide-react';
import { GlassTabs } from '@/components/liquid-glass/glass-tabs';
import {
  modeNames,
  stamp,
  type Checkpoint,
  type FeinCoDrawSketch,
  type PrerequisiteBridge,
  type StudentSession,
} from '@/lib/types';
import { type AudioServices, type InputMode, useSpeech } from './useSpeech';
import { assessmentSource } from './assessment';
import FeinCaterpillar, { FeinLiveStage } from '@/components/FeinCaterpillar';
import { deadline, unlockVoicePlayer } from '@/lib/voice-player';
import { PrerequisiteBridgeCard } from './PrerequisiteBridgeCard';
import { MathText } from '@/components/MathText';

const isPhoneLayout = () => window.matchMedia('(max-width: 960px)').matches;

/** Puts the question or Fein's newest answer on screen, starting from its first line. */
export function showLatestReply(thread: HTMLElement | null) {
  const replies = thread?.querySelectorAll<HTMLElement>('.rf-fein-message');
  const latest = replies?.[replies.length - 1];
  if (thread && latest) thread.scrollTop = latest.offsetTop - thread.offsetTop - 6;
}

/** On a phone the conversation sits below the board, which stays at the top of the screen where there is room. */
export function bringIntoView(element: HTMLElement | null) {
  if (!element || !isPhoneLayout()) return;
  const board = element.closest('.rf-study-grid')?.querySelector<HTMLElement>('.rf-player-card');
  const covered = board && getComputedStyle(board).position === 'sticky' ? board.offsetHeight : 0;
  window.scrollBy({ top: element.getBoundingClientRect().top - covered - 10, behavior: 'smooth' });
}

export const inputChoices: { mode: InputMode; label: string }[] = [
  { mode: 'voice', label: 'Giọng nói' },
  { mode: 'dictation', label: 'Đọc chính tả' },
  { mode: 'chat', label: 'Nhập chữ' },
];
type FollowUp = {
  question: string;
  reply: string;
  evidence?: string;
  prerequisite?: PrerequisiteBridge;
};
type Props = {
  checkpoint: Checkpoint;
  number: number;
  session: StudentSession;
  lessonTitle?: string;
  mode: InputMode;
  setMode: (mode: InputMode) => void;
  services: AudioServices;
  autoMic: boolean;
  setAutoMic: (value: boolean) => void;
  onSketch?: (sketch: FeinCoDrawSketch) => void;
  onTurn: (answer: string, requestId: string) => Promise<void>;
  onContinue: () => void;
};
export function CheckpointConversation({
  checkpoint,
  number,
  session,
  lessonTitle = 'Bài giảng hiện tại',
  mode,
  setMode,
  services,
  autoMic,
  setAutoMic,
  onSketch,
  onTurn,
  onContinue,
}: Props) {
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [minimized, setMinimized] = useState(false);
  const [chattingMore, setChattingMore] = useState(false);
  const [followUps, setFollowUps] = useState<FollowUp[]>([]);
  const [lastFollowTicket, setLastFollowTicket] = useState<string | undefined>(undefined);
  const heading = useRef<HTMLHeadingElement>(null);
  const threadRef = useRef<HTMLDivElement>(null);
  const dock = useRef<HTMLElement>(null);
  const pending = useRef(false);
  const submission = useRef<{ answer: string; id: string } | null>(null);
  const turns = session.turns.filter((turn) => turn.checkpointId === checkpoint.id);
  const complete = session.completed.includes(checkpoint.id);
  const wasCompleteOnMount = useRef(complete);
  const choices = checkpoint.mode === 'apply' ? checkpoint.choices ?? [] : [];
  const isChoice = choices.length > 1;
  const speech = useSpeech(
    mode,
    receiveWords,
    session.id,
    services,
    checkpoint.title + '. ' + checkpoint.prompt,
  );
  const latestText =
    followUps.at(-1)?.reply || turns.at(-1)?.evaluation.feedback || checkpoint.prompt;
  const commands = useRef({
    start: speech.start,
    speak: speech.speak,
    autoMic,
    complete,
    chattingMore,
    isChoice,
    canRead: speech.canRead,
    sending,
    mode,
    lastFollowTicket,
    onContinue,
  });
  commands.current = {
    start: speech.start,
    speak: speech.speak,
    autoMic,
    complete,
    chattingMore,
    isChoice,
    canRead: speech.canRead,
    sending,
    mode,
    lastFollowTicket,
    onContinue,
  };

  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
    bringIntoView(dock.current);
  }, []);

  useEffect(() => {
    showLatestReply(threadRef.current);
  }, [turns.length, followUps.length]);

  useEffect(() => {
    if (mode !== 'voice') return;
    let expired = false;
    const timer = window.setTimeout(async () => {
      const first = commands.current;
      const heard =
        first.canRead &&
        (await first.speak(latestText, first.lastFollowTicket ?? turns.at(-1)?.evaluation.audioTicket));
      const latest = commands.current;
      // Moving on closes the conversation, so only when the learner has heard the feedback in it.
      if (
        heard &&
        !expired &&
        latest.complete &&
        !wasCompleteOnMount.current &&
        !latest.chattingMore &&
        !pending.current
      ) {
        latest.onContinue();
        return;
      }
      if (
        !expired &&
        latest.mode === 'voice' &&
        latest.autoMic &&
        (!latest.complete || latest.chattingMore) &&
        (!latest.isChoice || latest.chattingMore) &&
        !pending.current
      ) {
        void latest.start();
      }
    }, 0);
    return () => {
      expired = true;
      window.clearTimeout(timer);
    };
  }, [mode, latestText, turns.length, followUps.length, services.sttEngine]);

  async function submit(value: string) {
    const answer = value.trim();
    if (!answer || pending.current) return;
    speech.dropMic();
    if (complete) {
      await submitFollowUp(answer);
      return;
    }
    pending.current = true;
    setSending(true);
    setError('');
    try {
      if (submission.current?.answer !== answer) {
        const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
          byte.toString(16).padStart(2, '0'),
        ).join('');
        submission.current = { answer, id };
      }
      await onTurn(answer, submission.current.id);
      submission.current = null;
      setDraft('');
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Chưa gửi được câu trả lời.');
    } finally {
      pending.current = false;
      setSending(false);
    }
  }

  async function submitFollowUp(question: string) {
    if (!question.trim() || pending.current) return;
    pending.current = true;
    setSending(true);
    setError('');
    try {
      const history = [
        ...turns.flatMap((t) => [t.answer, t.evaluation.feedback]),
        ...followUps.flatMap((f) => [f.question, f.reply]),
      ].slice(-8);
      const res = await fetch('/api/sessions/' + encodeURIComponent(session.id) + '/help', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          at: checkpoint.at,
          checkpointId: checkpoint.id,
          question,
          history,
        }),
        signal: deadline(60_000),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Chưa nhận được phản hồi.');
      setLastFollowTicket(data.audioTicket);
      if (data.sketch) onSketch?.(data.sketch);
      setFollowUps((prev) => [
        ...prev,
        { question, reply: data.reply, evidence: data.evidence, prerequisite: data.prerequisite },
      ]);
      setDraft('');
    } catch (failure) {
      const own = failure instanceof Error && !['TypeError', 'TimeoutError', 'AbortError'].includes(failure.name);
      setError(own ? failure.message : 'Kết nối bị gián đoạn. Hãy gửi lại câu hỏi.');
    } finally {
      pending.current = false;
      setSending(false);
    }
  }

  function receiveWords(words: string) {
    if (isChoice && !complete) {
      const normalize = (s: string) =>
        s
          .toLocaleLowerCase('vi')
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .replace(/đ/g, 'd')
          .replace(/[^\p{L}\p{N} ]/gu, '')
          .trim();
      const said = normalize(words).replace(/^(?:em chon|toi chon|chon|dap an)\s+/, '');
      const numberWords: Record<string, string> = { bon: '4', sau: '6', tam: '8', 'muoi hai': '12' };
      const asDigits = said.replace(/muoi hai|\b(?:bon|sau|tam)\b/g, (word) => numberWords[word]);
      const letter = ['a', 'b', 'c', 'd'].indexOf(said);
      const match =
        letter >= 0
          ? choices[letter]
          : choices.find(
              (c) => normalize(c) === asDigits || normalize(c).replace(/ trang$/, '') === asDigits,
            );
      if (match) {
        setDraft(match);
        setError('');
      } else {
        setError('Fein chưa nghe rõ phương án. Bạn có thể nói lại chữ cái hoặc bấm chọn đáp án.');
      }
      return;
    }
    const combined = [draft.trim(), words].filter(Boolean).join(' ').slice(0, 3000);
    setDraft(combined);
    if (mode === 'voice' && (!isChoice || complete)) void submit(combined);
  }

  function toggleMicrophone() {
    unlockVoicePlayer();
    if (speech.phase === 'listening') {
      if (mode === 'voice') setAutoMic(false);
      speech.stop();
    } else {
      if (mode === 'voice') setAutoMic(true);
      void speech.start();
    }
  }

  function speakingStatus() {
    if (sending) return 'Fein đang suy nghĩ…';
    if (speech.speaking) return 'Fein đang nói';
    if (speech.phase === 'listening') return 'Fein đang nghe';
    if (speech.phase === 'requesting') return 'Đang mở micro';
    if (speech.phase === 'transcribing') return 'Đang chép lời';
    if (complete) return unmarked ? 'Có thể học tiếp' : 'Đã vượt qua điểm dừng';
    return isChoice ? 'Chọn một đáp án' : 'Đến lượt bạn';
  }

  const unmarked = Boolean(turns.at(-1)?.evaluation.unmarked);
  const status = speakingStatus();
  const showComposer = !complete || chattingMore;

  return (
    <section
      ref={dock}
      className={'rf-fein-dock rf-dialog' + (minimized ? ' rf-minimized' : '')}
      aria-labelledby="rf-checkpoint-title"
    >
      {!minimized && (
        <div className="rf-dock-card">
          <div className="rf-dialog-banner">
            <div className="rf-banner-meta">
              <p className="rf-eyebrow">
                Điểm dừng {String(number).padStart(2, '0')} · {stamp(checkpoint.at)}
              </p>
              <h2 id="rf-checkpoint-title" ref={heading} tabIndex={-1}>
                {modeNames[checkpoint.mode]}
              </h2>
              <span className="rf-speaking-status" role="status">
                <i className={speech.speaking || speech.phase === 'listening' ? 'live' : ''} />
                {status}
              </span>
            </div>
            <div className="rf-banner-actions">
              {mode === 'voice' && (speech.canRead) && (
                <button
                  type="button"
                  className="rf-replay"
                  disabled={sending || speech.phase !== 'idle' || speech.speaking}
                  onClick={() => void speech.speak(latestText, lastFollowTicket ?? turns.at(-1)?.evaluation.audioTicket)}
                  aria-label="Nghe lại lời Fein"
                  title="Nghe lại lời Fein"
                >
                  <Volume2 size={17} />
                </button>
              )}
              <button
                type="button"
                className="rf-replay"
                onClick={() => setMinimized(true)}
                aria-label="Thu gọn hộp thoại để xem slide"
                title="Thu gọn hộp thoại"
              >
                <Minimize2 size={16} />
              </button>
            </div>
          </div>

          <div className="rf-dialog-body">
            <div className="rf-conversation" ref={threadRef} aria-live="polite">
              <p className="rf-fein-message">
                <strong>Fein</strong>
                <MathText text={checkpoint.prompt} />
              </p>
              {checkpoint.note && (
                <p className="rf-teacher-note">
                  <strong>Lời nhắn của giảng viên</strong>
                  <MathText text={checkpoint.note} />
                </p>
              )}
              {turns.map((turn, i) => (
                <div className="rf-turn" key={i}>
                  <p className="rf-your-message">
                    <strong>Bạn (Lượt {i + 1})</strong>
                    {turn.answer}
                  </p>
                  <p className="rf-fein-message">
                    <strong>
                      Fein
                      {turn.evaluation.roteSuspected && (
                        <span
                          style={{
                            marginLeft: 8,
                            fontSize: '0.7rem',
                            padding: '2px 8px',
                            borderRadius: 999,
                            background: '#fef3c7',
                            color: '#92400e',
                            fontWeight: 600,
                          }}
                        >
                          {turn.evaluation.transcriptSimilarity !== undefined
                            ? `Giống ${turn.evaluation.transcriptSimilarity}% lời giảng`
                            : 'Hãy nói bằng lời của bạn'}
                        </span>
                      )}
                      {turn.evaluation.deepeningAsked && (
                        <span
                          style={{
                            marginLeft: 8,
                            fontSize: '0.7rem',
                            padding: '2px 8px',
                            borderRadius: 999,
                            background: '#e0f2fe',
                            color: '#0b3b66',
                            fontWeight: 600,
                          }}
                        >
                          Câu hỏi đào sâu
                        </span>
                      )}
                      {turn.evaluation.sketch && (
                        <span
                          style={{
                            marginLeft: 8,
                            fontSize: '0.7rem',
                            padding: '2px 8px',
                            borderRadius: 999,
                            background: '#fff1f2',
                            color: '#be123c',
                            fontWeight: 600,
                          }}
                        >
                          {turn.evaluation.sketch.annotations?.length
                          ? '✏️ Đã khoanh đỏ & vẽ gợi ý trên bảng'
                          : '✏️ Đã vẽ gợi ý'}
                        </span>
                      )}
                    </strong>
                    <MathText text={turn.evaluation.feedback} />
                    <small className="rf-engine">{assessmentSource(turn.evaluation)}</small>
                  </p>
                  {turn.evaluation.prerequisite && i === turns.length - 1 && !complete && (
                    <PrerequisiteBridgeCard
                      bridge={turn.evaluation.prerequisite}
                      currentLessonId={session.lessonId}
                      currentLessonTitle={lessonTitle}
                      currentAt={checkpoint.at}
                      sessionId={session.id}
                    />
                  )}
                </div>
              ))}
              {followUps.map((item, i) => (
                <div className="rf-turn" key={'f-' + i}>
                  <p className="rf-your-message">
                    <strong>Bạn</strong>
                    {item.question}
                  </p>
                  <p className="rf-fein-message">
                    <strong>Fein</strong>
                    <MathText text={item.reply} />
                  </p>
                  {item.prerequisite && (
                    <PrerequisiteBridgeCard
                      bridge={item.prerequisite}
                      currentLessonId={session.lessonId}
                      currentLessonTitle={lessonTitle}
                      currentAt={checkpoint.at}
                      sessionId={session.id}
                    />
                  )}
                </div>
              ))}
            </div>

            {!showComposer && (
              <FeinLiveStage
                mood={
                  speech.speaking
                    ? 'speaking'
                    : speech.phase === 'listening'
                      ? 'listening'
                      : sending
                        ? 'thinking'
                        : 'idle'
                }
                audioElement={speech.activeAudio}
                audioLevel={speech.level}
                size={108}
                onPressFein={() => {
                  setChattingMore(true);
                  if (mode === 'chat') setMode('voice');
                  void speech.start();
                }}
              />
            )}

            {complete && (
              <div className="rf-pass-banner">
                <p>
                  <CheckCircle2 size={17} />
                  <span>
                    {unmarked
                      ? 'Fein chưa chấm được lượt này, nhưng bạn có thể học tiếp.'
                      : 'Bạn đã vượt qua điểm dừng này!'}
                  </span>
                </p>
                <div className="rf-pass-actions">
                  <button type="button" className="rf-primary rf-continue" onClick={onContinue}>
                    Tiếp tục bài học <ArrowRight size={16} />
                  </button>
                  <button
                    type="button"
                    className="rf-secondary"
                    onClick={() => setChattingMore((v) => !v)}
                  >
                    <MessageCircle size={15} />
                    {chattingMore ? 'Ẩn khung chat' : 'Hỏi thêm Fein'}
                  </button>
                </div>
              </div>
            )}

            {speech.notice && (
              <p className="rf-alert" role="status">
                {speech.notice}
              </p>
            )}

            {showComposer &&
              (isChoice && !complete ? (
                <>
                  <FeinLiveStage
                    mood={
                      speech.speaking
                        ? 'speaking'
                        : speech.waking
                          ? 'waking'
                          : speech.phase === 'listening'
                            ? 'listening'
                            : sending
                              ? 'thinking'
                              : speech.sleeping
                                ? 'sleeping'
                                : 'idle'
                    }
                    audioElement={speech.activeAudio}
                    audioLevel={speech.level}
                    wakeProgress={speech.wakeProgress}
                    size={108}
                    onPressFein={() => {
                      if (speech.waking) return;
                      if (mode === 'chat') setMode('voice');
                      if (speech.phase === 'listening') speech.stop();
                      else void speech.start();
                    }}
                  />
                  <form
                    className="rf-choice-form"
                    onSubmit={(ev) => {
                      ev.preventDefault();
                      void submit(draft);
                    }}
                  >
                  <fieldset disabled={sending}>
                    <legend>
                      <ListChecks size={16} /> Chọn một đáp án (được thử lại đến khi đúng)
                    </legend>
                    {choices.map((choice, i) => (
                      <label key={i} className={'rf-choice' + (draft === choice ? ' selected' : '')}>
                        <input
                          type="radio"
                          name="rf-choice"
                          value={choice}
                          checked={draft === choice}
                          onChange={() => setDraft(choice)}
                        />
                        <span className="rf-choice-letter">{String.fromCharCode(65 + i)}</span>
                        <span><MathText text={choice} /></span>
                        {draft === choice && <Check size={16} />}
                      </label>
                    ))}
                  </fieldset>
                  {mode === 'voice' && (
                    <div className="rf-microphone">
                      <button
                        type="button"
                        className="rf-secondary"
                        disabled={sending || ['requesting', 'transcribing'].includes(speech.phase)}
                        onClick={() => (speech.phase === 'listening' ? speech.stop() : void speech.start())}
                      >
                        <Mic size={15} />
                        {speech.phase === 'listening' ? 'Dừng micro' : 'Đọc phương án'}
                      </button>
                      <small>{speech.heard || 'Nói A/B/C/D hoặc đáp án.'}</small>
                    </div>
                  )}
                    <button className="rf-primary" type="submit" disabled={!choices.includes(draft) || sending}>
                      {sending ? 'Đang chấm…' : 'Kiểm tra đáp án'} <ArrowRight size={16} />
                    </button>
                  </form>
                </>
              ) : (
                <>
                  <div className="min-w-0 max-w-full overflow-x-auto">
                    <GlassTabs
                      aria-label="Cách trò chuyện với Fein"
                      className="rf-input-modes"
                      size="sm"
                      value={mode}
                      onValueChange={(next) => setMode(next as InputMode)}
                      options={inputChoices.map((c) => ({ value: c.mode, label: c.label }))}
                    />
                  </div>
                  <FeinLiveStage
                    mood={
                      speech.speaking
                        ? 'speaking'
                        : speech.waking
                          ? 'waking'
                          : speech.phase === 'listening'
                            ? 'listening'
                            : sending
                              ? 'thinking'
                              : speech.sleeping
                                ? 'sleeping'
                                : 'idle'
                    }
                    audioElement={speech.activeAudio}
                    audioLevel={speech.level}
                    wakeProgress={speech.wakeProgress}
                    size={108}
                    onPressFein={() => {
                      if (speech.waking) return;
                      if (mode === 'chat') setMode('voice');
                      toggleMicrophone();
                    }}
                  />
                  {mode !== 'chat' && (
                    <div className="flex min-w-0 max-w-full items-center justify-between gap-2 overflow-hidden rounded-xl bg-slate-50 px-3 py-1.5 text-xs text-slate-600">
                      <span className="min-w-0 flex-1 truncate">
                        {speech.heard ||
                          (mode === 'dictation'
                            ? 'Chạm Fein để đọc chính tả…'
                            : 'Chạm Fein hoặc nói trực tiếp…')}
                      </span>
                      <button
                        type="button"
                        className="shrink-0 font-semibold text-[#0b3b66] hover:underline disabled:opacity-40 pointer-coarse:min-h-11 pointer-coarse:px-2"
                        disabled={
                          sending ||
                          speech.phase === 'requesting' ||
                          speech.phase === 'transcribing'
                        }
                        onClick={toggleMicrophone}
                      >
                        <Mic size={13} className="mr-1 inline" />
                        {speech.phase === 'listening' ? 'Nói xong' : speech.speaking ? 'Ngắt lời Fein' : 'Bật mic'}
                      </button>
                    </div>
                  )}
                  <form
                    className="min-w-0 max-w-full"
                    onSubmit={(ev) => {
                      ev.preventDefault();
                      void submit(draft);
                    }}
                  >
                    <label htmlFor="rf-answer">
                      {complete
                        ? 'Hỏi hoặc trao đổi thêm với Fein'
                        : mode === 'dictation'
                          ? 'Bản chép có thể chỉnh sửa'
                          : 'Câu trả lời của bạn'}
                    </label>
                    <textarea
                      id="rf-answer"
                      className="w-full min-w-0"
                      rows={2}
                      maxLength={3000}
                      placeholder={
                        complete
                          ? 'Nhập câu hỏi thêm về đoạn này…'
                          : checkpoint.mode === 'trap'
                            ? 'Bạn thấy lỗi ở chỗ nào và sửa thế nào?'
                            : 'Giải thích theo cách hiểu của bạn…'
                      }
                      value={draft}
                      disabled={sending}
                      onChange={(ev) => {
                        // Words still being recognised would be added to what is typed now.
                        speech.dropMic();
                        setDraft(ev.target.value);
                      }}
                    />
                    <div className="rf-send-row">
                      <small>
                        {complete
                          ? 'Đang trò chuyện tự do với Fein'
                          : `Lượt ${turns.length + 1} · Không giới hạn lượt cho đến khi đạt`}
                      </small>
                      <button
                        type="submit"
                        className="rf-primary"
                        disabled={!draft.trim() || sending || speech.phase === 'transcribing'}
                      >
                        {sending ? 'Fein đang suy nghĩ…' : complete ? 'Gửi cho Fein' : 'Gửi câu trả lời'}{' '}
                        <Send size={15} />
                      </button>
                    </div>
                  </form>
                </>
              ))}

            {error && (
              <p className="rf-alert" role="alert">
                {error}
              </p>
            )}
          </div>
        </div>
      )}

      {minimized && (
        <div className="rf-dock-mascot-wrap">
          <button
            type="button"
            className="rf-dock-restore"
            onClick={() => setMinimized(false)}
          >
            <Maximize2 size={15} /> Mở Fein · {modeNames[checkpoint.mode]}
          </button>
          <div
            aria-hidden="true"
            className={
              'rf-dock-mascot' +
              (speech.speaking ? ' speaking' : speech.phase === 'listening' ? ' listening' : '')
            }
            onClick={() => setMinimized(false)}
            style={{ cursor: 'pointer' }}
          >
            <FeinCaterpillar
              size={72}
              mood={speech.speaking ? 'speaking' : speech.phase === 'listening' ? 'listening' : 'idle'}
              audioElement={speech.activeAudio}
              audioLevel={speech.level}
            />
          </div>
        </div>
      )}
    </section>
  );
}
