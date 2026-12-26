// Kept in this tab's storage rather than in the URL, so no outside link can enroll someone.
const KEY = 'rf-pending-enroll';
const MAX_AGE_MS = 15 * 60_000;

export function rememberEnroll(courseId: string): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ courseId, at: Date.now() }));
  } catch {
    // Without storage the student only has to press the button again after signing in.
  }
}

export function takePendingEnroll(): string | null {
  try {
    const raw = sessionStorage.getItem(KEY);
    sessionStorage.removeItem(KEY);
    const saved = raw ? (JSON.parse(raw) as { courseId?: unknown; at?: unknown }) : null;
    return typeof saved?.courseId === 'string' && Date.now() - Number(saved.at) < MAX_AGE_MS ? saved.courseId : null;
  } catch {
    return null;
  }
}
