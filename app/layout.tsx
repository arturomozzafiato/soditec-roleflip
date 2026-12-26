import type { Metadata } from 'next';
import 'katex/dist/katex.min.css';
import './globals.css';
import './studio.css';
import Header from '@/components/Header';
import Footer from '@/components/Footer';
import FeinGlobalAssistant from '@/components/FeinGlobalAssistant';
import { GlassToaster } from '@/components/liquid-glass/glass-toast';
import { currentUser, isTeacher } from '@/lib/auth';
import { isolatedDemo } from '@/lib/demo-access';

export const metadata: Metadata = {
  title: {
    default: 'RoleFlip',
    template: '%s · RoleFlip',
  },
  description:
    'Nền tảng học tập đối thoại giọng nói trực tiếp & bảng trắng 60fps cùng Sâu Fein trên RoleFlip.',
  icons: {
    icon: '/fein-avatar/Fein-SoDiTEC.png',
  },
  openGraph: {
    title: 'RoleFlip',
    description: 'Chạm vào Sâu Fein để trò chuyện trực tiếp bằng giọng nói và học sâu bản chất.',
    images: ['/fein-avatar/Fein-SoDiTEC.png'],
  },
};

export default async function Layout({ children }: { children: React.ReactNode }) {
  const [user, teacher] = await Promise.all([currentUser(), isTeacher()]);
  return (
    <html lang="vi">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=Be+Vietnam+Pro:wght@400;500;600;700&family=JetBrains+Mono:wght@500;600&family=Patrick+Hand&display=swap"
          rel="stylesheet"
        />
      </head>
      <body className="sd-body">
        <Header demo={isolatedDemo()} initialUser={user} initialTeacher={teacher} />
        <div className="sd-main-wrap">{children}</div>
        <FeinGlobalAssistant />
        <GlassToaster
          title="RoleFlip"
          labels={{ less: 'Thu gọn', clear: 'Xoá hết' }}
        />
        <Footer />
      </body>
    </html>
  );
}
