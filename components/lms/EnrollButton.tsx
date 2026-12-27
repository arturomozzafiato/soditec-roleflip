'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { CheckCircle2 } from 'lucide-react';
import { api, json, message } from '@/components/api';

/** Enrolls the signed-in learner and opens the course. */
export default function EnrollButton({ courseId }: { courseId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function enroll() {
    setBusy(true);
    setError('');
    const course = '/courses/' + encodeURIComponent(courseId);
    try {
      await api('/api/lms' + course + '/enroll', json('POST', { action: 'enroll' }));
      router.push(course);
    } catch (err) {
      setError(message(err));
      setBusy(false);
    }
  }

  return (
    <>
      <button type="button" className="sd-btn-cta" disabled={busy} onClick={() => void enroll()}>
        <CheckCircle2 size={15} /> {busy ? 'Đang ghi danh…' : 'Ghi danh'}
      </button>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </>
  );
}
