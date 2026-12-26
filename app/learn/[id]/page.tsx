import LearnRoomClient from '@/components/learner/LearnRoomClient';
import { requireAuthenticatedPage } from '@/lib/auth';

export const dynamic = 'force-dynamic';

export default async function LearnPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) {
    if (typeof v === 'string') qs.set(k, v);
    else if (Array.isArray(v)) {
      for (const item of v) qs.append(k, item);
    }
  }
  const query = qs.toString();
  await requireAuthenticatedPage('/learn/' + encodeURIComponent(id) + (query ? '?' + query : ''));
  return <LearnRoomClient />;
}
