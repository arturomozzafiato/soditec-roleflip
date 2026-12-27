'use client';

import { useEffect } from 'react';

export default function ErrorPage({ error }: { error: Error & { digest?: string } }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  // A full reload rather than reset(): after a new release the old page can no longer load its own scripts.
  return (
    <main className="sd-state" role="alert">
      <img src="/fein-avatar/idle.png" alt="" />
      <h1>Trang này gặp lỗi</h1>
      <p>Hãy tải lại trang. Phần bài học bạn đã hoàn thành vẫn được lưu.</p>
      <div className="actions">
        <button type="button" className="btn primary" onClick={() => window.location.reload()}>
          Tải lại trang
        </button>
        <a href="/" className="btn">
          Về trang chủ
        </a>
      </div>
      {error.digest && <small className="fine">Mã lỗi để báo quản trị viên: {error.digest}</small>}
    </main>
  );
}
