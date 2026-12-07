import { currentAdminProfileId, currentUser, isAdmin, isTeacher } from '@/lib/auth';
import { route } from '@/lib/http';

export function GET() {
  return route(async () => {
    const [user, teacher, admin, adminProfileId] = await Promise.all([
      currentUser(),
      isTeacher(),
      isAdmin(),
      currentAdminProfileId(),
    ]);
    return {
      user,
      isTeacher: teacher,
      isAdmin: admin,
      adminProfileId,
      googleClientId: process.env.GOOGLE_CLIENT_ID || null,
    };
  });
}
