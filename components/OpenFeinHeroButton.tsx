'use client';

import { Mic } from 'lucide-react';
import FeinCaterpillar from './FeinCaterpillar';
import { GlassBadge } from '@/components/liquid-glass/glass-badge';
import { GlassButton } from '@/components/liquid-glass/glass-button';
import { GlassCard } from '@/components/liquid-glass/glass-card';
import { useFeinGpuWakeState } from '@/lib/use-fein-gpu-wake';

export default function OpenFeinHeroButton({ variant = 'button' }: { variant?: 'button' | 'stage' }) {
  const { powerState, wakeProgress } = useFeinGpuWakeState();
  const heroMood =
    powerState === 'waking' ? 'waking' : powerState === 'sleeping' ? 'sleeping' : 'idle';

  if (variant === 'stage') {
    return (
      <div
        className="relative w-full rounded-[34px] p-3"
        style={{
          background:
            'radial-gradient(circle at 22% 20%, rgba(56, 163, 241, 0.42) 0%, transparent 55%), radial-gradient(circle at 82% 80%, rgba(242, 183, 5, 0.34) 0%, transparent 52%), linear-gradient(135deg, rgba(11, 59, 102, 0.14) 0%, rgba(18, 103, 214, 0.24) 100%)',
        }}
      >
        <GlassCard tint={0.62} blur={4} className="relative w-full p-6">
          <GlassBadge className="absolute top-4 right-4 !bg-[#1267d6] text-white">
            Live
          </GlassBadge>
          <button
            type="button"
            onClick={() => window.dispatchEvent(new CustomEvent('rf-open-fein'))}
            aria-label="Chạm vào Sâu Fein để đánh thức hoặc bật micro nói chuyện ngay"
            className="grid w-full cursor-pointer justify-items-center gap-3 border-0 bg-transparent p-0"
          >
            <FeinCaterpillar size={156} mood={heroMood} wakeProgress={wakeProgress} />
            <span
              style={{
                fontSize: '0.86rem',
                fontWeight: 600,
                color: heroMood === 'waking' ? '#92400e' : '#0b3b66',
                background:
                  heroMood === 'waking'
                    ? 'rgba(254, 243, 199, 0.88)'
                    : 'rgba(255, 255, 255, 0.72)',
                padding: '6px 15px',
                borderRadius: 999,
                border: '1px solid rgba(255, 255, 255, 0.85)',
              }}
            >
              {heroMood === 'waking'
                ? `🌅 Sâu Fein đang thức dậy… ${wakeProgress > 0 ? `${Math.min(99, Math.round(wakeProgress))}%` : ''}`
                : heroMood === 'sleeping'
                  ? '💤 Sâu Fein đang ngủ · Chạm để đánh thức Fein'
                  : '🎙️ Chạm vào Fein để nói chuyện ngay'}
            </span>
          </button>
        </GlassCard>
      </div>
    );
  }

  return (
    <GlassButton
      size="lg"
      material="tinted"
      className="bg-[#0b3b66] text-white"
      icon={<Mic size={18} />}
      iconPosition="start"
      onClick={() => window.dispatchEvent(new CustomEvent('rf-open-fein'))}
    >
      {heroMood === 'waking'
        ? 'Sâu Fein đang thức dậy…'
        : heroMood === 'sleeping'
          ? 'Đánh thức & Trò chuyện với Fein'
          : 'Trò chuyện với Fein'}
    </GlassButton>
  );
}
