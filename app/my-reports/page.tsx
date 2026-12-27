import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import MyReportsClient, { type LearnerReportEntry } from '@/components/learner/MyReportsClient';
import { GlassButton } from '@/components/liquid-glass/glass-button';
import { currentUser, learnerIdentity, requireAuthenticatedPage } from '@/lib/auth';
import { getLesson, listLearnerFinishedSessions } from '@/lib/store';

export const metadata = { title: 'Báo cáo học tập' };
export const dynamic = 'force-dynamic';

export default async function MyReportsPage() {
  await requireAuthenticatedPage('/my-reports');
  const [owner, user] = await Promise.all([learnerIdentity(), currentUser()]);
  const rawReports = listLearnerFinishedSessions(owner, user?.id, 50);

  const reports: LearnerReportEntry[] = rawReports.map((r) => {
    const checkpointTitles: Record<string, string> = {};
    try {
      const lesson = getLesson(r.session.lessonId);
      for (const cp of lesson.checkpoints) {
        checkpointTitles[cp.id] = cp.title;
      }
    } catch {
      // ignore if lesson deleted
    }
    return {
      ...r,
      checkpointTitles,
    };
  });

  return (
    <main className="sd-container" style={{ paddingTop: 40, paddingBottom: 72 }}>
      <div className="sd-section-header" style={{ marginBottom: 22, alignItems: 'flex-end' }}>
        <div>
          <h1
            style={{
              fontSize: 'clamp(1.65rem, 3vw, 2.2rem)',
              fontWeight: 700,
              letterSpacing: '-0.025em',
              color: 'var(--sd-navy, #0b3b66)',
            }}
          >
            Báo cáo học tập
          </h1>
          <p className="fine" style={{ marginTop: 4 }}>
            Xem lại kết quả và nhận xét của giảng viên theo từng bài.
          </p>
        </div>
        <GlassButton asChild size="md" material="clear" icon={<ArrowRight />} className="text-[#0b3b66]">
          <Link href="/courses">Khoá học</Link>
        </GlassButton>
      </div>

      <MyReportsClient reports={reports} isSignedIn={Boolean(user)} />
    </main>
  );
}
