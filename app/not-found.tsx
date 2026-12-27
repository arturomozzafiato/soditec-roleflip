import Link from 'next/link';

export const metadata = { title: 'Không tìm thấy trang' };

export default function NotFound() {
  return (
    <main className="sd-state">
      <img src="/fein-avatar/idle.png" alt="" />
      <h1>Không tìm thấy trang này</h1>
      <p>Liên kết có thể đã cũ, hoặc nội dung chưa được mở cho học viên.</p>
      <div className="actions">
        <Link href="/courses" className="btn primary">
          Xem các khoá học
        </Link>
        <Link href="/" className="btn">
          Về trang chủ
        </Link>
      </div>
    </main>
  );
}
