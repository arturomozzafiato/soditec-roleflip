import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { currentUser, isTeacher } from '@/lib/auth';
import DemoLesson from './DemoLesson';
import styles from './demo.module.css';

export const metadata: Metadata = { title: 'Bài học mẫu' };
export const dynamic = 'force-dynamic';

export default async function DemoPage() {
  const [user, teacher] = await Promise.all([currentUser(), isTeacher()]);
  return (
    <main className={styles.page}>
      <Link href="/" className={styles.back}>
        <ArrowLeft size={16} aria-hidden="true" /> Trang chủ
      </Link>
      <header className={styles.intro}>
        <h1>Trung bình và trung vị</h1>
        <p>Xem bảng nửa phút, rồi giải thích lại cho Fein.</p>
        <p className={styles.note}>
          Bài học mẫu, không cần tài khoản hay micro. Bảng không có tiếng và câu trả lời của Fein được soạn sẵn.
        </p>
      </header>
      <DemoLesson signedIn={Boolean(user) || teacher} />
    </main>
  );
}
