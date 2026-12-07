import { currentAdminProfileId, isAdmin } from '@/lib/auth';
import { DEFAULT_FEIN_VOICE_ID } from '@/lib/fein-voice-profiles';
import AdminGate from '@/components/AdminGate';
import TeacherNav from '@/components/lms/TeacherNav';
import VoiceStudioClient from '@/components/lms/VoiceStudioClient';

export const dynamic = 'force-dynamic';

export default async function TeacherVoiceStudioPage() {
  const [admin, adminProfileId] = await Promise.all([isAdmin(), currentAdminProfileId()]);

  return (
    <main className="shell studio-page">
      <TeacherNav />
      <div className="page-intro">
        <div>
          <h1>Phòng thu giọng AI · 4 Giọng Fein</h1>
        </div>
      </div>
      {!admin ? (
        <AdminGate />
      ) : (
        <VoiceStudioClient initialVoiceId={adminProfileId || DEFAULT_FEIN_VOICE_ID} />
      )}
    </main>
  );
}
