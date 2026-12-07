'use client';
import { useRouter } from 'next/navigation';
import { LogOut } from 'lucide-react';
export default function Logout() {
  const router = useRouter();
  return (
    <button
      className="btn small"
      onClick={async () => {
        await Promise.all([
          fetch('/api/auth/logout', { method: 'POST' }),
          fetch('/api/teacher/auth', { method: 'DELETE' }),
        ]);
        window.dispatchEvent(new CustomEvent('rf-auth-change'));
        router.refresh();
      }}
    >
      <LogOut size={15} />
      Đăng xuất
    </button>
  );
}
