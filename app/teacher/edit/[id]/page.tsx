import { isolatedDemo } from '@/lib/demo-access';
import { isTeacher, requireAuthenticatedPage } from '@/lib/auth';
import { getLesson } from '@/lib/store';
import { demo } from '@/lib/demo';
import Editor from '@/components/Editor';
import Login from '@/components/Login';
import { notFound } from 'next/navigation';
export const metadata = { title: 'Chỉnh sửa bài học' };
export default async function Edit({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await requireAuthenticatedPage('/teacher/edit/' + encodeURIComponent(id));
  if (!(await isTeacher())) return <Login demoEnabled={isolatedDemo()} />;
  let l;
  try {
    l = getLesson(id);
  } catch {
    notFound();
  }
  return <Editor sample={demo} initial={l} />;
}

