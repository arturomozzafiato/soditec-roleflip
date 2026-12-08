'use client';

import { useEffect, useRef, useState } from 'react';
import {
  AudioLines,
  Keyboard,
  Maximize2,
  Mic,
  Minimize2,
  Play,
  Send,
  Volume2,
  X,
} from 'lucide-react';
import FeinCaterpillar, { FeinLiveStage } from '@/components/FeinCaterpillar';
import { inputChoices } from './CheckpointConversation';
import { PrerequisiteBridgeCard } from './PrerequisiteBridgeCard';
import { useSpeech, type InputMode, type AudioServices } from './useSpeech';
import { stamp, type FeinCoDrawSketch, type PrerequisiteBridge } from '@/lib/types';

export function FeinHelp({
  at,
  sessionId,
  lessonId,
  lessonTitle,
  mode,
  setMode,
  services,
  onSketch,
  onClose,
  onResume,
  onSeekSource,
}: {
  at: number;
  sessionId: string;
  lessonId: string;
  lessonTitle: string;
  mode: InputMode;
  setMode: (mode: InputMode) => void;
  services: AudioServices;
  onSketch?: (sketch: FeinCoDrawSketch) => void;
  onClose: () => void;
  onResume: () => void;
  onSeekSource: (seconds: number) => void;
}) {
  const [draft, setDraft] = useState('');
  const [lines, setLines] = useState<
    { text: string; sourceAt?: number; prerequisite?: PrerequisiteBridge; hasSketch?: boolean }[]
  >([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [minimized, setMinimized] = useState(false);
  const [lastTicket, setLastTicket] = useState<string | undefined>(undefined);
  const locked = useRef(false);
  const alive = useRef(true);
  const threadRef = useRef<HTMLDivElement>(null);

  const speech = useSpeech(
    mode,
    (words) => {
      setDraft(words);
      if (mode === 'voice') void ask(words);
    },
    sessionId,
    services,
    'Câu hỏi về bài giảng',
  );

  const start = useRef(speech.start);
  start.current = speech.start;

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, [mode]);

  useEffect(() => {
    const el = threadRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lines.length]);

  async function ask(question: string) {
    if (locked.current || !question.trim()) return;
    locked.current = true;
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/sessions/' + encodeURIComponent(sessionId) + '/help', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ at, question, history: lines.slice(-8).map(line => line.text) }),
      });
      if (!res.ok) throw Error();
      const { reply, audioTicket, evidence, sketch, prerequisite } = await res.json();
      if (!alive.current) return;
      setLastTicket(audioTicket);
      if (sketch) onSketch?.(sketch);
      const marker = typeof evidence === 'string' ? evidence.split(' — ')[0].match(/(\d+):(\d{2})/) : null;
      const sourceAt = marker ? Number(marker[1]) * 60 + Number(marker[2]) : undefined;
      setLines((prev) => [
        ...prev,
        { text: question },
        { text: reply, sourceAt, prerequisite, hasSketch: Boolean(sketch) },
      ]);
      setDraft('');
      if (mode === 'voice') {
        await speech.speak(reply, undefined, audioTicket);
      }
    } catch {
      if (alive.current) setError('Chưa nhận được phản hồi. Hãy thử lại.');
    } finally {
      locked.current = false;
      if (alive.current) setBusy(false);
    }
  }

  const introMessage = `Bạn đang tạm dừng ở ${stamp(at)}. Bạn cần Fein giải thích lại phần nào?`;
  const introSpokenRef = useRef(false);
  const speakRef = useRef(speech.speak);
  speakRef.current = speech.speak;

  useEffect(() => {
    if (introSpokenRef.current || mode !== 'voice') return;
    introSpokenRef.current = true;
    void speakRef.current(introMessage);
  }, [introMessage, mode]);

  const latestReply = lines.length >= 2 ? lines[lines.length - 1].text : introMessage;

  return (
    <aside
      className={'rf-fein-dock rf-help-dock rf-dialog' + (minimized ? ' rf-minimized' : '')}
      aria-label="Hỏi Fein khi chưa hiểu"
    >
      {!minimized && (
        <div className="rf-dock-card">
          <div className="rf-dialog-banner">
            <div className="rf-banner-meta">
              <p className="rf-eyebrow">Hỗ trợ tức thì · 00:00 – {stamp(at)}</p>
              <h2>Hỏi Fein về đoạn vừa xem</h2>
              <span className="rf-speaking-status" role="status">
                <i className={speech.speaking || speech.phase === 'listening' ? 'live' : ''} />
                {busy
                  ? 'Fein đang suy nghĩ…'
                  : speech.speaking
                    ? 'Fein đang nói'
                    : speech.phase === 'listening'
                      ? 'Fein đang lắng nghe câu hỏi'
                      : 'Sẵn sàng hỗ trợ bạn'}
              </span>
            </div>
            <div className="rf-banner-actions">
              {mode === 'voice' && latestReply && speech.canRead && (
                <button
                  type="button"
                  className="rf-replay"
                  disabled={busy || speech.phase !== 'idle' || speech.speaking}
                  onClick={() => void speech.speak(latestReply, undefined, lastTicket)}
                  aria-label="Nghe lại lời Fein"
                >
                  <Volume2 size={17} />
                </button>
              )}
              <button
                type="button"
                className="rf-replay"
                onClick={() => setMinimized(true)}
                aria-label="Thu gọn"
              >
                <Minimize2 size={16} />
              </button>
              <button type="button" className="rf-replay" onClick={onClose} aria-label="Đóng hỗ trợ">
                <X size={16} />
              </button>
            </div>
          </div>

          <div className="rf-dialog-body">
            <div className="rf-conversation" ref={threadRef} aria-live="polite">
              <p className="rf-fein-message">
                <strong>Fein</strong>
                {introMessage}
              </p>
              {lines.map((line, i) => (
                <div key={i}>
                  <p className={i % 2 ? 'rf-fein-message' : 'rf-your-message'}>
                    <strong>
                      {i % 2 ? 'Fein' : 'Bạn'}
                      {line.hasSketch && (
                        <span
                          style={{
                            marginLeft: 8,
                            fontSize: '0.7rem',
                            padding: '2px 8px',
                            borderRadius: 999,
                            background: '#eff6ff',
                            color: '#0b3b66',
                            fontWeight: 600,
                          }}
                        >
                          ✏️ Đã vẽ sơ đồ trên bảng trắng
                        </span>
                      )}
                    </strong>
                    {line.text}
                    {line.sourceAt !== undefined && (
                      <span style={{ display: 'block', marginTop: 6 }}>
                        {line.sourceAt <= at + 1 ? (
                          <button
                            type="button"
                            className="rf-text-action rf-help-source"
                            onClick={() => onSeekSource(line.sourceAt!)}
                          >
                            <Play size={13} /> Nghe lại lời giảng · {stamp(line.sourceAt)}
                          </button>
                        ) : (
                          <span
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: 4,
                              fontSize: '0.75rem',
                              color: '#52637a',
                              fontWeight: 500,
                            }}
                          >
                            Sẽ giải thích kỹ hơn tại mốc {stamp(line.sourceAt)}
                          </span>
                        )}
                      </span>
                    )}
                  </p>
                  {line.prerequisite && (
                    <PrerequisiteBridgeCard
                      bridge={line.prerequisite}
                      currentLessonId={lessonId}
                      currentLessonTitle={lessonTitle}
                      currentAt={at}
                      sessionId={sessionId}
                    />
                  )}
                </div>
              ))}
            </div>

            <div className="rf-modes" role="group" aria-label="Cách hỏi Fein">
              {inputChoices.map(({ mode: value, label }) => {
                const Icon = value === 'voice' ? AudioLines : value === 'dictation' ? Mic : Keyboard;
                return (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={mode === value}
                    onClick={() => setMode(value)}
                  >
                    <Icon size={15} />
                    {label}
                  </button>
                );
              })}
            </div>

            {mode !== 'chat' && (
              <div className="rf-microphone">
                <button
                  type="button"
                  className="rf-secondary"
                  disabled={busy || speech.speaking}
                  onClick={() => (speech.phase === 'listening' ? speech.stop() : void speech.start())}
                >
                  <Mic size={15} />
                  {speech.phase === 'listening' ? 'Dừng micro' : 'Bật micro hỏi Fein'}
                </button>
                <small>{speech.heard || 'Nói câu hỏi của bạn, Fein đang lắng nghe.'}</small>
              </div>
            )}

            <FeinLiveStage
              mood={
                speech.speaking
                  ? 'speaking'
                  : speech.waking
                    ? 'waking'
                    : speech.phase === 'listening'
                      ? 'listening'
                      : busy
                        ? 'thinking'
                        : speech.sleeping
                          ? 'sleeping'
                          : 'idle'
              }
              audioElement={speech.activeAudio}
              audioLevel={speech.level}
              wakeProgress={speech.wakeProgress}
              size={152}
              onPressFein={() => {
                if (speech.waking) return;
                if (mode === 'chat') setMode('voice');
                if (speech.phase === 'listening') speech.stop();
                else void speech.start();
              }}
            />

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void ask(draft);
              }}
            >
              <label htmlFor="rf-help-input">Câu hỏi của bạn</label>
              <textarea
                id="rf-help-input"
                rows={2}
                maxLength={1000}
                placeholder={`Ví dụ: Nhờ Fein giải thích kỹ hơn ý vừa rồi trong «${
                  lessonTitle.length <= 46
                    ? lessonTitle
                    : lessonTitle.slice(0, 46).replace(/\s+\S*$/, '') + '…'
                }»...`}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
              />
              <div className="rf-send-row">
                <button
                  type="button"
                  className="rf-secondary"
                  onClick={onResume}
                >
                  <Play size={14} fill="currentColor" /> Đã hiểu · Xem tiếp
                </button>
                <button
                  className="rf-primary"
                  disabled={busy || !draft.trim()}
                >
                  {busy ? 'Fein đang trả lời…' : 'Hỏi Fein'} <Send size={15} />
                </button>
              </div>
            </form>
            {(error || speech.notice) && (
              <p className="rf-alert" role="status">
                {error || speech.notice}
              </p>
            )}
          </div>
        </div>
      )}

      {minimized && (
        <div className="rf-dock-mascot-wrap">
          <button type="button" className="rf-dock-restore" onClick={() => setMinimized(false)}>
            <Maximize2 size={15} /> Mở lại Fein hỗ trợ ({stamp(at)})
          </button>
          <div className="rf-dock-mascot" onClick={() => setMinimized(false)} style={{ cursor: 'pointer' }}>
            <FeinCaterpillar
              size={72}
              mood={speech.waking ? 'waking' : speech.sleeping ? 'sleeping' : 'idle'}
              wakeProgress={speech.wakeProgress}
            />
          </div>
        </div>
      )}
    </aside>
  );
}
