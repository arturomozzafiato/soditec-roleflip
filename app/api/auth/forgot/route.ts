import { clientAddress } from '@/lib/ai-guard';
import { flushDatabaseCloudSyncNow } from '@/lib/db-cloud-sync';
import { body, route } from '@/lib/http';
import { mailConfigured, sendMail } from '@/lib/mailer';
import { AppError } from '@/lib/store';
import { createPasswordReset, RESET_MINUTES } from '@/lib/users';

const WINDOW_MS = 3_600_000;
const requests = new Map<string, number[]>();

function throttle(key: string, max: number) {
  const now = Date.now();
  for (const [k, times] of requests) if (times[times.length - 1] <= now - WINDOW_MS) requests.delete(k);
  const recent = (requests.get(key) || []).filter((at) => at > now - WINDOW_MS);
  if (recent.length >= max)
    throw new AppError('Bạn đã yêu cầu nhiều lần. Hãy kiểm tra hộp thư hoặc thử lại sau một giờ.', 429);
  requests.set(key, [...recent, now]);
}

export function POST(req: Request) {
  return route(async () => {
    if (!mailConfigured())
      throw new AppError('Hệ thống chưa bật gửi email. Vui lòng liên hệ giảng viên phụ trách.', 503);
    const data = (await body(req)) as Record<string, unknown>;
    const email = String(data.email || '').trim().toLowerCase();
    throttle(`ip:${clientAddress(req)}`, 20);
    throttle(`email:${email.slice(0, 160)}`, 3);

    const reset = createPasswordReset(email);
    if (reset) {
      // The token must survive an instance restart before the student opens the email.
      await flushDatabaseCloudSyncNow().catch(() => {});
      const origin = process.env.PUBLIC_ORIGIN!.trim().replace(/\/+$/, '');
      await sendMail({
        to: reset.email,
        subject: 'Đặt lại mật khẩu RoleFlip',
        text: [
          `Chào ${reset.name},`,
          '',
          `Mở liên kết sau trong ${RESET_MINUTES} phút để đặt mật khẩu mới:`,
          // A fragment is never sent to servers, so the token stays out of access logs and referrers.
          `${origin}/reset-password#token=${reset.token}`,
          '',
          'Nếu bạn không yêu cầu, hãy bỏ qua email này. Mật khẩu của bạn không thay đổi.',
        ].join('\n'),
      }).catch((err) => {
        console.error('[RoleFlip] password reset email failed:', err instanceof Error ? err.message : err);
        throw new AppError('Chưa gửi được email. Vui lòng thử lại sau ít phút.', 503);
      });
    }
    // Same answer either way, so this form does not tell strangers who has an account.
    return { ok: true };
  });
}
