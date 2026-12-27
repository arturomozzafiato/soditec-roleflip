'use client';

import { useEffect, useState } from 'react';
import { PenTool, RotateCcw, X } from 'lucide-react';
import { formatMathForWhiteboard } from '@/lib/math-format';
import type { FeinCoDrawSketch } from '@/lib/types';
import {
  HAND,
  UI,
  clamp,
  easeOutCubic,
  ellipsePts,
  hashSeed,
  jitterPolyline,
  measureText,
  partialPts,
  pathD,
  wrapLines,
} from './whiteboard-geometry';

/**
 * Standalone 60fps Live Co-Drawing Canvas where Fein sketches auxiliary flowcharts,
 * comparisons, and red-marker callouts in real time (works on both Whiteboard & MP4/YouTube lessons!).
 */
export function FeinCoDrawBoard({
  sketch,
  onClose,
  compact = false,
}: {
  sketch: FeinCoDrawSketch;
  onClose?: () => void;
  compact?: boolean;
}) {
  const totalSec = 3.2;
  const [elapsed, setElapsed] = useState(0);
  const [runKey, setRunKey] = useState(0);

  useEffect(() => {
    setElapsed(0);
    let raf = 0;
    const t0 = performance.now();
    const loop = (ts: number) => {
      const sec = (ts - t0) / 1000;
      if (sec >= totalSec) {
        setElapsed(totalSec);
        return;
      }
      setElapsed(sec);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [sketch.id, runKey]);

  const prog = easeOutCubic(clamp(elapsed / totalSec, 0, 1));
  const seed = hashSeed(sketch.id);

  const nodes = sketch.steps
    .filter((s) => s.action.type === 'node' && s.action.text)
    .map((s) => formatMathForWhiteboard(s.action.text!.trim()))
    .slice(0, 3);
  const leftItems = sketch.steps
    .filter((s) => s.action.type === 'left' && s.action.text)
    .map((s) => formatMathForWhiteboard(s.action.text!.trim()));
  const rightItems = sketch.steps
    .filter((s) => s.action.type === 'right' && s.action.text)
    .map((s) => formatMathForWhiteboard(s.action.text!.trim()));
  const noteItem = formatMathForWhiteboard(
    sketch.steps.find((s) => s.action.type === 'note' && s.action.text)?.action.text?.trim() ||
      'Đối chiếu sơ đồ này với lời giảng gốc rồi diễn đạt lại theo ý hiểu của bạn.',
  );

  const isCompare = sketch.layout === 'compare' && (leftItems.length > 0 || rightItems.length > 0);
  const VB_W = 1200;
  const VB_H = 500;
  const cleanTitle = formatMathForWhiteboard(sketch.title);

  const penPos =
    prog < 0.99
      ? {
          x: 110 + ((prog * 3.1) % 1) * 940,
          y: isCompare ? (prog < 0.5 ? 210 : 280) : 130 + Math.floor(prog * 3) * 108,
        }
      : null;

  return (
    <div
      className="rf-fein-codraw-card"
      aria-label="Bảng trắng Fein vẽ minh hoạ trực tiếp"
      style={{
        background: '#ffffff',
        border: '1.5px solid rgba(18, 103, 214, 0.28)',
        borderRadius: compact ? 14 : 18,
        overflow: 'hidden',
        boxShadow: '0 10px 28px rgba(11, 59, 102, 0.1)',
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
          padding: '9px 14px',
          background: 'linear-gradient(90deg, #0b3b66 0%, #1267d6 100%)',
          color: '#ffffff',
          fontSize: '0.8rem',
        }}
      >
        <span
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 7,
            fontWeight: 600,
            minWidth: 0,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
        >
          <PenTool size={14} color="#f2b705" />
          <span>{cleanTitle}</span>
        </span>
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
          <button
            type="button"
            onClick={() => setRunKey((k) => k + 1)}
            style={{
              border: '1px solid rgba(255,255,255,0.32)',
              background: 'rgba(255,255,255,0.16)',
              color: '#ffffff',
              borderRadius: 999,
              padding: '4px 12px',
              minHeight: 36,
              fontSize: '0.74rem',
              fontWeight: 600,
              display: 'inline-flex',
              alignItems: 'center',
              gap: 5,
              whiteSpace: 'nowrap',
              flexShrink: 0,
            }}
          >
            <RotateCcw size={12} /> Vẽ lại
          </button>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Đóng bảng vẽ Fein"
              style={{
                border: 0,
                background: 'rgba(255,255,255,0.18)',
                color: '#ffffff',
                borderRadius: '50%',
                width: 36,
                height: 36,
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
              }}
            >
              <X size={13} />
            </button>
          )}
        </div>
      </div>

      {/* On a phone the drawing keeps a readable size and is swiped sideways. */}
      <div style={{ overflowX: 'auto' }}>
      <svg
        viewBox={`0 0 ${VB_W} ${VB_H}`}
        preserveAspectRatio="xMidYMid meet"
        role="img"
        aria-label={cleanTitle}
        style={{ width: '100%', minWidth: 720, height: 'auto', display: 'block' }}
      >
        <defs>
          <pattern id="wbFeinDots" width="26" height="26" patternUnits="userSpaceOnUse">
            <circle cx="2" cy="2" r="1.2" fill="#dbeafe" />
          </pattern>
        </defs>
        <rect width={VB_W} height={VB_H} fill="#f1f5f9" />
        <rect
          x="24"
          y="16"
          width={VB_W - 48}
          height={VB_H - 32}
          rx="16"
          fill={sketch.trigger === 'mistake' ? '#fffdf7' : '#ffffff'}
          stroke="#cbd5e1"
          strokeWidth="1.5"
        />
        <rect x="24" y="16" width={VB_W - 48} height={VB_H - 32} rx="16" fill="url(#wbFeinDots)" />

        <text x="56" y="56" fontFamily={HAND} fontSize="29" fontWeight="700" fill="#0b3b66">
          {cleanTitle}
        </text>
        <path
          d={pathD(
            partialPts(
              jitterPolyline(
                [
                  [56, 66],
                  [Math.min(1120, 60 + measureText(cleanTitle, 29, 'hand')), 66],
                ],
                seed,
                1.2,
              ),
              clamp(prog / 0.2, 0, 1),
            ),
          )}
          fill="none"
          stroke="#1267d6"
          strokeWidth="3"
          strokeLinecap="round"
        />

        {isCompare ? (
          <>
            {prog > 0.12 && (
              <g opacity={clamp((prog - 0.12) / 0.25, 0, 1)}>
                <rect x="56" y="88" width="522" height="296" rx="14" fill="#fff1f2" stroke="#fb7185" strokeWidth="2.2" />
                <text x="80" y="124" fontFamily={UI} fontSize="20" fontWeight="700" fill="#be123c">
                  ⚠ Điểm cần rà soát lại
                </text>
                {wrapLines(leftItems.join(' '), 472, 21, 'ui', 6).map((ln, idx) => (
                  <text key={idx} x="80" y={162 + idx * 31} fontFamily={UI} fontSize="20.5" fill="#4c0519">
                    {ln}
                  </text>
                ))}
              </g>
            )}

            {prog > 0.35 && (
              <g opacity={clamp((prog - 0.35) / 0.25, 0, 1)}>
                <rect x="622" y="88" width="522" height="296" rx="14" fill="#ecfdf5" stroke="#10b981" strokeWidth="2.2" />
                <text x="646" y="124" fontFamily={UI} fontSize="20" fontWeight="700" fill="#047857">
                  ✓ Hướng suy luận &amp; kiểm chứng đúng
                </text>
                {wrapLines(rightItems.join(' • '), 472, 21, 'ui', 6).map((ln, idx) => (
                  <text key={idx} x="646" y={162 + idx * 31} fontFamily={UI} fontSize="20.5" fill="#064e3b">
                    {ln}
                  </text>
                ))}
                {prog > 0.65 && (
                  <path
                    d={pathD(
                      partialPts(
                        ellipsePts(883, 224, 248, 92, seed + 7),
                        clamp((prog - 0.65) / 0.25, 0, 1),
                      ),
                    )}
                    fill="none"
                    stroke="#e11d48"
                    strokeWidth="3.5"
                    strokeLinecap="round"
                  />
                )}
              </g>
            )}
          </>
        ) : (
          <>
            {nodes.map((nd, idx) => {
              const startP = 0.1 + idx * 0.24;
              const localP = clamp((prog - startP) / 0.22, 0, 1);
              if (localP <= 0) return null;
              const y = 84 + idx * 106;
              const palettes = [
                { bg: '#eff6ff', border: '#3b82f6', text: '#0c2340' },
                { bg: '#f0fdfa', border: '#0d9488', text: '#134e4a' },
                { bg: '#fefce8', border: '#eab308', text: '#422006' },
              ];
              const pal = palettes[idx % palettes.length];
              const lines = wrapLines(nd, 1020, 21.5, 'ui', 2);
              return (
                <g key={idx} opacity={localP}>
                  <rect x="56" y={y} width="1088" height="84" rx="13" fill={pal.bg} stroke={pal.border} strokeWidth="2.2" />
                  {lines.map((ln, li) => (
                    <text
                      key={li}
                      x="82"
                      y={y + (lines.length === 1 ? 50 : 36 + li * 29)}
                      fontFamily={UI}
                      fontSize="21"
                      fontWeight={li === 0 ? '600' : '500'}
                      fill={pal.text}
                    >
                      {ln}
                    </text>
                  ))}
                  {idx < nodes.length - 1 && localP > 0.7 && (
                    <g stroke="#64748b" strokeWidth="2.6" fill="none" strokeLinecap="round">
                      <line x1="600" y1={y + 85} x2="600" y2={y + 104} />
                      <polyline points={`593,${y + 98} 600,${y + 105} 607,${y + 98}`} />
                    </g>
                  )}
                </g>
              );
            })}

            {prog > 0.72 && nodes.length >= 2 && (
              <path
                d={pathD(
                  partialPts(
                    ellipsePts(600, 232, 536, 46, seed + 13),
                    clamp((prog - 0.72) / 0.2, 0, 1),
                  ),
                )}
                fill="none"
                stroke="#e11d48"
                strokeWidth="3.2"
                strokeDasharray="10 5"
                strokeLinecap="round"
              />
            )}
          </>
        )}

        {prog > 0.8 && (
          <g opacity={clamp((prog - 0.8) / 0.2, 0, 1)}>
            <rect x="56" y="406" width="1088" height="58" rx="12" fill="#0b3b66" />
            <text x="82" y="442" fontFamily={UI} fontSize="19.5" fontWeight="600" fill="#fef08a">
              💡 {wrapLines(noteItem, 1020, 19.5, 'ui', 1)[0]}
            </text>
          </g>
        )}

        {penPos && (
          <g transform={`translate(${penPos.x} ${penPos.y}) rotate(-28)`}>
            <rect x="-6" y="-66" width="12" height="50" rx="4" fill="#0b3b66" />
            <rect x="-6" y="-25" width="12" height="8" fill="#f2b705" />
            <polygon points="-6,-15 6,-15 0,0" fill="#e11d48" />
          </g>
        )}
      </svg>
      </div>
    </div>
  );
}
