'use client';

import { useState } from 'react';
import type { FeinVoiceId } from '@/lib/fein-voice-profiles';
import VoiceStudioClient from './VoiceStudioClient';

/**
 * The studio listens for Space, B, P and R on the whole page and keeps the screen awake, so it exists only
 * while the panel is open.
 */
export default function AdminVoiceStudioPanel({ initialVoiceId }: { initialVoiceId: FeinVoiceId }) {
  const [open, setOpen] = useState(false);
  return (
    <details
      className="panel"
      style={{ marginTop: 24, padding: '14px 18px' }}
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary style={{ cursor: 'pointer', fontWeight: 700, color: '#0b3b66' }}>
        Phòng thu 4 giọng hệ thống Fein (Quản trị viên)
      </summary>
      {open && (
        <div style={{ marginTop: 14 }}>
          <VoiceStudioClient initialVoiceId={initialVoiceId} />
        </div>
      )}
    </details>
  );
}
