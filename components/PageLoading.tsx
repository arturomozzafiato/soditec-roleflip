/** Drawn at once when a page is opened, while the server is still reading its data. */
export default function PageLoading() {
  return (
    <main className="sd-loading" aria-busy="true" aria-label="Đang tải trang">
      <i />
      <i />
      <i />
    </main>
  );
}
