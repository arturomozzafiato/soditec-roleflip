import type { Metadata } from 'next';
import Link from 'next/link';
import DemoLesson from './DemoLesson';
import styles from './demo.module.css';

export const metadata: Metadata = { title: 'Bài học mẫu | RoleFlip' };

export default function DemoPage() {
  return (
    <main className={styles.page}>
      <Link href="/" className={styles.back}>← Trang chủ</Link>
      <header className={styles.intro}>
        <p className={styles.label}>Bài học mẫu · Thống kê</p>
        <h1>Trung bình và trung vị</h1>
        <p>Thử xem bảng trắng, bắt lỗi lập luận và quay lại đúng bước cần ôn.</p>
        <p className={styles.note}>Mở cho mọi người, không cần tài khoản hay micrô. Bài mẫu dùng phản hồi soạn sẵn.</p>
      </header>
      <DemoLesson />
    </main>
  );
}
