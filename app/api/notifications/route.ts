import { currentUser, isTeacher } from '@/lib/auth';
import { body, route } from '@/lib/http';
import { listNotificationsFor, markNotificationsRead } from '@/lib/users';

export function GET() {
  return route(async () => {
    const [user, teacher] = await Promise.all([currentUser(), isTeacher()]);
    const notifications = listNotificationsFor(user?.id ?? null, teacher);
    const unreadCount = notifications.filter((n) => !n.read).length;
    return { notifications, unreadCount };
  });
}

export function POST(req: Request) {
  return route(async () => {
    const [user, teacher] = await Promise.all([currentUser(), isTeacher()]);
    const data = (await body(req).catch(() => ({}))) as Record<string, unknown>;
    const id = typeof data.id === 'string' && data.id ? data.id : undefined;
    markNotificationsRead(user?.id ?? null, teacher, id);
    const notifications = listNotificationsFor(user?.id ?? null, teacher);
    const unreadCount = notifications.filter((n) => !n.read).length;
    return { notifications, unreadCount };
  });
}
