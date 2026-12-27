import { isolatedDemo } from '@/lib/demo-access';
import { isTeacher, requireAuthenticatedPage } from '@/lib/auth';
import { getLesson } from '@/lib/store';
import { demo } from '@/lib/demo';
import Editor from '@/components/Editor';
import Login from '@/components/Login';
import { notFound } from 'next/navigation';
export const metadata = { title: 'Tạo bài học' };
export default async function New({ searchParams }: { searchParams: Promise<{ copy?: string }> }) {
  await requireAuthenticatedPage('/teacher/new');
  if (!(await isTeacher())) return <Login demoEnabled={isolatedDemo()} />;
  const from = (await searchParams).copy;
  if (!from) return <Editor sample={demo} />;
  let l;
  try {
    l = getLesson(from);
  } catch {
    notFound();
  }
  return <Editor sample={demo} initial={l} copy />;
}

