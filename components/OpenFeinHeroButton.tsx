'use client';

import FeinCaterpillar from './FeinCaterpillar';
import { useFeinGpuWakeState } from '@/lib/use-fein-gpu-wake';

export default function OpenFeinHeroButton({ variant = 'button' }: { variant?: 'button' | 'stage' }) {
  const { powerState, wakeProgress } = useFeinGpuWakeState();
  const heroMood =
    powerState === 'waking' ? 'waking' : powerState === 'sleeping' ? 'sleeping' : 'idle';

  if (variant === 'stage') {
    return (
      <button
        type="button"
        onClick={() => window.dispatchEvent(new CustomEvent('rf-open-fein'))}
        aria-label="Chạm vào Sâu Fein để đánh thức hoặc bật micro nói chuyện ngay"
        style={{
          border: '1px solid rgba(255, 255, 255, 0.92)',
          borderRadius: 34,
          padding: '28px 24px 22px',
          background:
            'radial-gradient(circle at 50% 38%, rgba(224, 242, 254, 0.85) 0%, rgba(255, 255, 255, 0.92) 72%)',
          boxShadow: '0 22px 54px rgba(11, 59, 102, 0.10), inset 0 1.5px 0 #ffffff',
          display: 'grid',
          justifyItems: 'center',
          gap: 12,
          cursor: 'pointer',
          width: '100%',
          transition: 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1), box-shadow 220ms ease',
        }}
      >
        <FeinCaterpillar size={148} mood={heroMood} wakeProgress={wakeProgress} />
        <span
          style={{
            fontSize: '0.86rem',
            fontWeight: 600,
            color: heroMood === 'waking' ? '#92400e' : '#0b3b66',
            background:
              heroMood === 'waking'
                ? 'rgba(254, 243, 199, 0.88)'
                : 'rgba(219, 234, 254, 0.72)',
            padding: '6px 14px',
            borderRadius: 999,
          }}
        >
          {heroMood === 'waking'
            ? `🌅 Sâu Fein đang thức dậy… ${wakeProgress > 0 ? `${Math.min(99, Math.round(wakeProgress))}%` : ''}`
            : heroMood === 'sleeping'
              ? '💤 Sâu Fein đang ngủ · Chạm để đánh thức Fein'
              : '🎙️ Chạm vào Fein để nói chuyện ngay'}
        </span>
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={() => window.dispatchEvent(new CustomEvent('rf-open-fein'))}
      className="sd-btn-primary"
      style={{
        minHeight: 44,
        padding: '6px 18px 6px 10px',
        display: 'inline-flex',
        alignItems: 'center',
        gap: 8,
      }}
    >
      <FeinCaterpillar size={30} mood={heroMood} wakeProgress={wakeProgress} />
      {heroMood === 'waking'
        ? 'Sâu Fein đang thức dậy…'
        : heroMood === 'sleeping'
          ? 'Đánh thức & Trò chuyện với Fein'
          : 'Trò chuyện với Fein'}
    </button>
  );
}
