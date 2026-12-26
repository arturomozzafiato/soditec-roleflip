import { currentAdminProfileId, currentUser, isAdmin, isTeacher, requireAuthenticatedPage } from '@/lib/auth';
import { isolatedDemo } from '@/lib/demo-access';
import { DEFAULT_VOICE_STUDIO_ID } from '@/lib/fein-voice-profiles';
import {
  getTeacherVoiceProfile,
  TEACHER_QUICK_VOICE_PROMPTS,
} from '@/lib/teacher-voice-store';
import Login from '@/components/Login';
import TeacherNav from '@/components/lms/TeacherNav';
import TeacherPersonalVoiceStudio from '@/components/lms/TeacherPersonalVoiceStudio';
import VoiceStudioClient from '@/components/lms/VoiceStudioClient';

export const dynamic = 'force-dynamic';

export default async function TeacherVoiceStudioPage() {
  await requireAuthenticatedPage('/teacher/voice-studio');
  const [teacher, admin, adminProfileId, user] = await Promise.all([
    isTeacher(),
    isAdmin(),
    currentAdminProfileId(),
    currentUser(),
  ]);

  if (!teacher) {
    return <Login demoEnabled={isolatedDemo()} loggedInStudent={user?.role === 'student' ? user : null} />;
  }

  const ownerId = user?.id || 'teacher:default';
  const personalProfile = getTeacherVoiceProfile(
    ownerId,
    user?.name ? `Giọng ${user.name}` : 'Giọng Giảng viên',
  );

  return (
    <main className="shell studio-page">
      <TeacherNav />
      <div className="page-intro">
        <div>
          <h1>Phòng thu giọng AI cá nhân</h1>
          <p>Thu âm giọng của chính bạn, bấm 1 nút để huấn luyện và dùng thuyết minh cho các khoá học.</p>
        </div>
      </div>

      <TeacherPersonalVoiceStudio
        initialProfile={personalProfile}
        prompts={TEACHER_QUICK_VOICE_PROMPTS}
      />

      {admin && (
        <details className="panel" style={{ marginTop: 24, padding: '14px 18px' }}>
          <summary style={{ cursor: 'pointer', fontWeight: 700, color: '#0b3b66' }}>
            Phòng thu 4 giọng hệ thống Fein (Quản trị viên)
          </summary>
          <div style={{ marginTop: 14 }}>
            <VoiceStudioClient initialVoiceId={adminProfileId || DEFAULT_VOICE_STUDIO_ID} />
          </div>
        </details>
      )}
    </main>
  );
}
