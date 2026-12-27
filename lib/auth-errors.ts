/**
 * What the sign-in page may say after a failed Google or Microsoft sign-in. The address carries only a code:
 * showing text taken from the address would let anyone put their own words on this page.
 */
const MESSAGES = {
  cancelled: 'Bạn đã huỷ đăng nhập. Hãy thử lại khi sẵn sàng.',
  expired: 'Phiên đăng nhập đã hết hạn. Hãy bấm đăng nhập lại.',
  unverified: 'Tài khoản này chưa xác minh địa chỉ email. Hãy xác minh email rồi thử lại.',
  not_hust: 'Tài khoản vừa chọn không thuộc Đại học Bách khoa Hà Nội (@sis.hust.edu.vn hoặc @hust.edu.vn).',
  unavailable: 'Cách đăng nhập này đang tạm ngưng. Hãy dùng email và mật khẩu.',
  failed: 'Đăng nhập chưa thành công. Hãy thử lại hoặc dùng email và mật khẩu.',
} as const;

export type SignInError = keyof typeof MESSAGES;

export function signInErrorCode(err: unknown): SignInError {
  const { status, message } = (err ?? {}) as { status?: unknown; message?: unknown };
  if (status === 400) return 'expired';
  if (status === 403) return 'not_hust';
  if (status === 503) return 'unavailable';
  if (status === 401 && /chưa xác minh/i.test(String(message))) return 'unverified';
  return 'failed';
}

export function signInErrorMessage(code: string | null | undefined): string {
  if (!code) return '';
  return Object.hasOwn(MESSAGES, code) ? MESSAGES[code as SignInError] : MESSAGES.failed;
}
