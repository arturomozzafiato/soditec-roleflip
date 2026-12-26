export type AuthField = 'name' | 'email' | 'password' | 'teacherCode';
export type AuthFieldErrors = Partial<Record<AuthField, string>>;

/** Checks every field at once, in the order they appear on screen. */
export function validateAuthForm(
  mode: 'login' | 'register',
  v: { name: string; email: string; password: string; role: 'student' | 'teacher'; teacherCode: string },
): AuthFieldErrors {
  const errors: AuthFieldErrors = {};
  const creating = mode === 'register';
  if (creating && v.name.trim().length < 2) errors.name = 'Vui lòng nhập họ và tên (ít nhất 2 ký tự).';
  if (!v.email.trim()) errors.email = 'Vui lòng nhập email.';
  else if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v.email.trim())) errors.email = 'Địa chỉ email chưa hợp lệ.';
  if (!v.password) errors.password = 'Vui lòng nhập mật khẩu.';
  else if (creating && v.password.length < 8) errors.password = 'Mật khẩu cần có ít nhất 8 ký tự.';
  if (creating && v.role === 'teacher' && !v.teacherCode.trim())
    errors.teacherCode = 'Vui lòng nhập mã xác thực Giảng viên.';
  return errors;
}
