import { requireTeacher } from '@/lib/auth';
import { body, field } from '@/lib/http';
import { AppError } from '@/lib/store';
import { vbeeSpeaking } from '@/lib/vbee';
import { prepareQuestionAudio } from '@/lib/vbee-preview';
export async function GET() {
  return Response.json({available:vbeeSpeaking()}, {headers:{'Cache-Control':'no-store'}});
}
export async function POST(request: Request) {
  try {
    await requireTeacher();
    if (!vbeeSpeaking()) throw new AppError('Chưa cấu hình dịch vụ giọng đọc.',503);
    const data=await body(request);
    const prompt=field(data.text,1200,'câu hỏi');
    const audio=await prepareQuestionAudio(prompt);
    return new Response(new Uint8Array(audio), {headers:{'Content-Type':'audio/mpeg','Cache-Control':'private, no-store'}});
  } catch (e) {
    return Response.json({error:e instanceof AppError?e.message:'Chưa tạo được giọng đọc.'},{status:e instanceof AppError?e.status:503});
  }
}

