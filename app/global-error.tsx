'use client';

/** Shown when the layout itself fails, so it cannot rely on the site's stylesheets. */
export default function GlobalError({ error }: { error: Error & { digest?: string } }) {
  return (
    <html lang="vi">
      <body
        style={{
          margin: 0,
          minHeight: '100vh',
          display: 'grid',
          placeItems: 'center',
          background: '#f4f7fb',
          color: '#0c2340',
          fontFamily: 'system-ui, sans-serif',
          textAlign: 'center',
        }}
      >
        <main style={{ padding: 24, maxWidth: 480 }}>
          <h1 style={{ fontSize: '1.4rem' }}>RoleFlip đang gặp lỗi</h1>
          <p style={{ lineHeight: 1.6 }}>Hãy tải lại trang. Nếu vẫn lỗi, bạn chờ vài phút rồi thử lại.</p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            style={{
              minHeight: 44,
              padding: '0 22px',
              border: 0,
              borderRadius: 999,
              background: '#0b3b66',
              color: '#ffffff',
              font: 'inherit',
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            Tải lại trang
          </button>
          {error.digest && <p style={{ fontSize: '0.8rem', color: '#52637a' }}>Mã lỗi: {error.digest}</p>}
        </main>
      </body>
    </html>
  );
}
