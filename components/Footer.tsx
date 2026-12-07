import Link from 'next/link';
import { SoDiTECxRoleFlipBrand } from './RoleFlipLogo';

export default function Footer() {
  return (
    <footer className="sd-footer">
      <div className="sd-footer-inner">
        <SoDiTECxRoleFlipBrand height={22} compact />
        <nav aria-label="Liên kết chân trang">
          <Link href="/">Trang chủ</Link>
          <Link href="/courses">Khoá học</Link>
          <Link href="/my-reports">Báo cáo</Link>
          <Link href="/teacher">Giảng viên</Link>
        </nav>
      </div>
    </footer>
  );
}
