'use client';

import { useEffect, useRef, useState } from 'react';
import {
  Maximize2,
  Mic,
  Minimize2,
  Play,
  Send,
  Volume2,
  X,
} from 'lucide-react';
import FeinCaterpillar, { FeinLiveStage } from '@/components/FeinCaterpillar';
import { GlassTabs } from '@/components/liquid-glass/glass-tabs';
import { inputChoices } from './CheckpointConversation';
import { PrerequisiteBridgeCard } from './PrerequisiteBridgeCard';
import { MathText } from '@/components/MathText';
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
        body: JSON.stringify({
          at,
          question,
          history: lines.slice(-8).map((line) => line.text),
          stream: true,
        }),
      });
      if (!res.ok) throw Error();

      let reply = '';
      let audioTicket: string | undefined;
      let evidence = '';
      let sketch: FeinCoDrawSketch | undefined;
      let prerequisite: PrerequisiteBridge | undefined;
      let leadStarted = false;
      let leadSpeakPromise: Promise<void> | null = null;

      const ct = res.headers.get('content-type') || '';
      if (ct.includes('application/x-ndjson') && res.body) {
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buf = '';
        const processLine = (line: string) => {
          const trimmed = line.trim();
          if (!trimmed) return;
          const evt = JSON.parse(trimmed) as {
            type?: 'lead' | 'done' | 'error';
            lead?: string;
            reply?: string;
            audioTicket?: string;
            evidence?: string;
            sketch?: FeinCoDrawSketch;
            prerequisite?: PrerequisiteBridge;
            error?: string;
          };
          if (evt.type === 'error') throw new Error(evt.error || 'Chưa nhận được phản hồi.');
          if (evt.type === 'lead' && evt.lead && !leadStarted) {
            leadStarted = true;
            if (mode === 'voice' && alive.current && evt.audioTicket) {
              // Start playing Sentence 1 immediately while Gemini finishes generating the rest!
              leadSpeakPromise = speech.speak(evt.lead, evt.audioTicket);
            }
          } else if (evt.type === 'done' && evt.reply) {
            reply = evt.reply;
            audioTicket = evt.audioTicket;
            evidence = evt.evidence || '';
            sketch = evt.sketch;
            prerequisite = evt.prerequisite;
          }
        };
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += decoder.decode(value, { stream: true });
          let nl = buf.indexOf('\n');
          while (nl >= 0) {
            processLine(buf.slice(0, nl));
            buf = buf.slice(nl + 1);
            nl = buf.indexOf('\n');
          }
        }
        if (buf.trim()) processLine(buf);
      } else {
        const data = await res.json();
        reply = data.reply;
        audioTicket = data.audioTicket;
        evidence = data.evidence || '';
        sketch = data.sketch;
        prerequisite = data.prerequisite;
      }

      if (!alive.current || !reply) return;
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
        if (leadSpeakPromise) {
          await leadSpeakPromise;
          // Play ONLY Sentence 2+ so Sentence 1 is never repeated!
          if (alive.current && audioTicket) {
            const rest = reply.replace(/^.+?[.!?…]\s*/, '').trim();
            if (rest && rest !== reply) {
              await speech.speak(reply, audioTicket, true);
            }
          }
        } else {
          await speech.speak(reply, audioTicket);
        }
        if (alive.current) void start.current();
      }
    } catch {
      if (alive.current) setError('Chưa nhận được phản hồi. Hãy thử lại.');
    } finally {
      locked.current = false;
      if (alive.current) setBusy(false);
    }
  }

  const autoMicStartedRef = useRef(false);

  useEffect(() => {
    if (autoMicStartedRef.current || mode === 'chat') return;
    autoMicStartedRef.current = true;
    const t = window.setTimeout(() => {
      if (alive.current) void start.current();
    }, 0);
    return () => window.clearTimeout(t);
  }, [mode]);

  const latestReply = lines.length >= 2 ? lines[lines.length - 1].text : '';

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
                  onClick={() => void speech.speak(latestReply, lastTicket)}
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
              {lines.length === 0 && (
                <p className="rf-fein-message">
                  <strong>Fein</strong>
                  {mode === 'chat'
                    ? 'Hãy nhập câu hỏi của bạn cho Fein.'
                    : 'Fein đang lắng nghe — hãy nói hoặc nhập câu hỏi của bạn.'}
                </p>
              )}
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
                    {i % 2 ? <MathText text={line.text} /> : line.text}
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

            <div className="min-w-0 max-w-full overflow-x-auto">
              <GlassTabs
                aria-label="Cách hỏi Fein"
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
                      : busy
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

            {mode !== 'chat' && (
              <div className="flex min-w-0 max-w-full items-center justify-between gap-2 overflow-hidden rounded-xl bg-slate-50 px-3 py-1.5 text-xs text-slate-600">
                <span className="min-w-0 flex-1 truncate">{speech.heard || 'Chạm Fein hoặc nói trực tiếp…'}</span>
                <button
                  type="button"
                  className="shrink-0 font-semibold text-[#0b3b66] hover:underline disabled:opacity-40"
                  disabled={busy || speech.speaking}
                  onClick={() => (speech.phase === 'listening' ? speech.stop() : void speech.start())}
                >
                  <Mic size={13} className="mr-1 inline" />
                  {speech.phase === 'listening' ? 'Dừng' : 'Bật mic'}
                </button>
              </div>
            )}

            <form
              className="min-w-0 max-w-full"
              onSubmit={(e) => {
                e.preventDefault();
                void ask(draft);
              }}
            >
              <label htmlFor="rf-help-input">Câu hỏi của bạn</label>
              <textarea
                id="rf-help-input"
                className="w-full min-w-0"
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
