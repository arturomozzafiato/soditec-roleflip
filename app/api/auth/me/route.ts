import { currentUser, isAdmin, isTeacher } from '@/lib/auth';
import { route } from '@/lib/http';

export function GET() {
  return route(async () => {
    const [user, teacher, admin] = await Promise.all([currentUser(), isTeacher(), isAdmin()]);
    return {
      user,
      isTeacher: teacher,
      isAdmin: admin,
      googleClientId: process.env.GOOGLE_CLIENT_ID || null,
    };
  });
}
