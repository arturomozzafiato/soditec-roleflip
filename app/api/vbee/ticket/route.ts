import { createHmac, randomUUID } from 'node:crypto';
import { requireLearner } from '@/lib/auth';
import { body, field, route } from '@/lib/http';
import { AppError, getLesson, getSession } from '@/lib/store';
import { vbeeListening } from '@/lib/vbee';

export async function POST(request: Request) {
  return route(async () => {
    if (!vbeeListening()) throw new AppError('VBee Streaming chưa được kết nối.', 503);
    const owner = await requireLearner();
    const data = await body(request);
    getSession(field(data.sessionId, 100, 'lượt học'), owner);
    const payload = Buffer.from(JSON.stringify({ id: randomUUID(), owner, exp: Date.now()+30000 })).toString('base64url');
    const signature = createHmac('sha256', process.env.ROLEFLIP_VBEE_BRIDGE_SECRET!).update(payload).digest('base64url');
    return { url: process.env.ROLEFLIP_VBEE_BRIDGE_URL, ticket: payload+'.'+signature };
  });
}

