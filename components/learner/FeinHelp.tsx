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
import { bringIntoView, inputChoices, showLatestReply } from './CheckpointConversation';
import { deadline, unlockVoicePlayer } from '@/lib/voice-player';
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
  autoMic,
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
  /** Whether the microphone may open without a tap: only once the learner has allowed it. */
  autoMic: boolean;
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
  const dock = useRef<HTMLElement>(null);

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
  const handsFree = useRef(autoMic);
  function openMic() {
    handsFree.current = true;
    void speech.start();
  }

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, [mode]);

  useEffect(() => {
    bringIntoView(dock.current);
  }, []);

  useEffect(() => {
    showLatestReply(threadRef.current);
  }, [lines.length]);

  async function ask(question: string) {
    if (locked.current || !question.trim()) return;
    speech.dropMic();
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
        signal: deadline(60_000),
      });
      if (!res.ok) {
        const failure = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(failure.error || 'Chưa nhận được phản hồi. Hãy thử lại.');
      }

      let reply = '';
      let audioTicket: string | undefined;
      let evidence = '';
      let sketch: FeinCoDrawSketch | undefined;
      let prerequisite: PrerequisiteBridge | undefined;
      let lead = '';
      let leadSpeakPromise: Promise<boolean> | null = null;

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
          if (evt.type === 'lead' && evt.lead && !lead) {
            lead = evt.lead;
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

      if (!alive.current) return;
      if (!reply) throw new Error('Fein bị ngắt giữa chừng. Hãy hỏi lại nhé.');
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
          // The rest follows without repeating the opening, unless the learner interrupted Fein.
          const heard = await leadSpeakPromise;
          if (heard && alive.current && audioTicket) await speech.speak(reply, audioTicket, lead);
        } else {
          await speech.speak(reply, audioTicket);
        }
        if (alive.current && handsFree.current) void start.current();
      }
    } catch (failure) {
      const own = failure instanceof Error && !['TypeError', 'SyntaxError', 'TimeoutError', 'AbortError'].includes(failure.name);
      if (alive.current) setError(own ? failure.message : 'Chưa nhận được phản hồi. Hãy thử lại.');
    } finally {
      locked.current = false;
      if (alive.current) setBusy(false);
    }
  }

  const autoMicStartedRef = useRef(false);

  useEffect(() => {
    if (autoMicStartedRef.current || mode === 'chat' || !handsFree.current) return;
    autoMicStartedRef.current = true;
    const t = window.setTimeout(() => {
      if (alive.current) void start.current();
    }, 0);
    return () => window.clearTimeout(t);
  }, [mode]);

  const latestReply = lines.length >= 2 ? lines[lines.length - 1].text : '';

  return (
    <section
      ref={dock}
      className={'rf-fein-dock rf-help-dock rf-dialog' + (minimized ? ' rf-minimized' : '')}
      aria-label="Hỏi Fein khi chưa hiểu"
    >
      {!minimized && (
        <div className="rf-dock-card">
          <div className="rf-dialog-banner">
            <div className="rf-banner-meta">
              <p className="rf-eyebrow">Đoạn {stamp(at)}</p>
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
                    : 'Bạn chưa rõ chỗ nào? Hãy nói hoặc nhập câu hỏi nhé.'}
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
                className="rf-input-modes"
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
                unlockVoicePlayer();
                if (speech.waking) return;
                if (mode === 'chat') setMode('voice');
                if (speech.phase === 'listening') speech.stop();
                else openMic();
              }}
            />

            {mode !== 'chat' && (
              <div className="flex min-w-0 max-w-full items-center justify-between gap-2 overflow-hidden rounded-xl bg-slate-50 px-3 py-1.5 text-xs text-slate-600">
                <span className="min-w-0 flex-1 truncate">{speech.heard || 'Chạm Fein hoặc nói trực tiếp…'}</span>
                <button
                  type="button"
                  className="shrink-0 font-semibold text-[#0b3b66] hover:underline disabled:opacity-40 pointer-coarse:min-h-11 pointer-coarse:px-2"
                  disabled={busy || ['requesting', 'transcribing'].includes(speech.phase)}
                  onClick={() => (speech.phase === 'listening' ? speech.stop() : openMic())}
                >
                  <Mic size={13} className="mr-1 inline" />
                  {speech.phase === 'listening' ? 'Nói xong' : speech.speaking ? 'Ngắt lời Fein' : 'Bật mic'}
                </button>
              </div>
            )}

            {speech.notice && (
              <p className="rf-alert" role="status">
                {speech.notice}
              </p>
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
                placeholder="Bạn chưa hiểu chỗ nào?"
                value={draft}
                onChange={(e) => {
                  speech.dropMic();
                  setDraft(e.target.value);
                }}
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
          <button type="button" className="rf-dock-restore" onClick={() => setMinimized(false)}>
            <Maximize2 size={15} /> Mở lại Fein hỗ trợ ({stamp(at)})
          </button>
          <div aria-hidden="true" className="rf-dock-mascot" onClick={() => setMinimized(false)} style={{ cursor: 'pointer' }}>
            <FeinCaterpillar
              size={72}
              mood={speech.waking ? 'waking' : speech.sleeping ? 'sleeping' : 'idle'}
              wakeProgress={speech.wakeProgress}
            />
          </div>
        </div>
      )}
    </section>
  );
}
