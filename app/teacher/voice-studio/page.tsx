import { isAdmin } from '@/lib/auth';
import AdminGate from '@/components/AdminGate';
import TeacherNav from '@/components/lms/TeacherNav';
import TrainedVoiceAuditionPanel from '@/components/lms/TrainedVoiceAuditionPanel';
import VoiceStudioClient from '@/components/lms/VoiceStudioClient';

export const dynamic = 'force-dynamic';

export default async function TeacherVoiceStudioPage() {
  const admin = await isAdmin();

  return (
    <main className="shell studio-page">
      <TeacherNav />
      <div className="page-intro">
        <div>
          <h1>Phòng thu giọng AI</h1>
        </div>
      </div>
      {!admin ? (
        <AdminGate />
      ) : (
        <>
          <TrainedVoiceAuditionPanel />
          <VoiceStudioClient />
        </>
      )}
    </main>
  );
}
