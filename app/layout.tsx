import type { Metadata } from 'next';
import './globals.css';
import './studio.css';
import Header from '@/components/Header';
import Footer from '@/components/Footer';
import FeinGlobalAssistant from '@/components/FeinGlobalAssistant';
import { currentUser, isTeacher } from '@/lib/auth';
import { isolatedDemo } from '@/lib/demo-access';

export const metadata: Metadata = {
  title: {
    default: 'SoDiTEC × RoleFlip — Học sâu qua đối thoại cùng Fein',
    template: '%s · SoDiTEC × RoleFlip',
  },
  description:
    'Nền tảng học tập đối thoại giọng nói trực tiếp cùng Trợ lý AI Fein của CLB SoDiTEC.',
  icons: {
    icon: '/brand/roleflip-mark.svg',
  },
  openGraph: {
    title: 'SoDiTEC × RoleFlip — Học sâu qua đối thoại cùng Fein',
    description: 'Chạm vào Sâu Fein để trò chuyện trực tiếp bằng giọng nói và học sâu bản chất.',
    images: ['/brand/og-soditec-x-roleflip.png'],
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
        <Footer />
      </body>
    </html>
  );
}
