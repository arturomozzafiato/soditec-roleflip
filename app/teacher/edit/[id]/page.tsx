import { isolatedDemo } from '@/lib/demo-access';
import { isTeacher } from '@/lib/auth';
import { getLesson } from '@/lib/store';
import { demo } from '@/lib/demo';
import Editor from '@/components/Editor';
import Login from '@/components/Login';
import { notFound } from 'next/navigation';
export default async function Edit({ params }: { params: Promise<{ id: string }> }) {
  if (!(await isTeacher())) return <Login demoEnabled={isolatedDemo()} />;
  let l;
  try {
    l = getLesson((await params).id);
  } catch {
    notFound();
  }
  return <Editor sample={demo} initial={l} />;
}

