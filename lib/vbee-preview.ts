import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { customVoiceUrl, vbeeAudio, vbeeSpeaking, vbeeVoiceCode } from './vbee';

const preparing = new Map<string, Promise<Buffer>>();
function filename(text: string) {
  const voiceTag = customVoiceUrl()
    ? `custom:${customVoiceUrl()}:${process.env.CUSTOM_TTS_VERSION || 'v2'}`
    : vbeeVoiceCode();
  const hash = createHash('sha256').update(JSON.stringify([voiceTag, text, 'vi-pronunciation-v5'])).digest('hex');
  const dir = resolve(process.env.ROLEFLIP_DATA_DIR || '.roleflip-data','question-audio');
  return { dir, path:join(dir,hash+'.mp3') };
}
export async function readQuestionAudio(text: string) {
  if (!vbeeSpeaking()) return null;
  try { return await readFile(filename(text).path); }
  catch (e) { if ((e as NodeJS.ErrnoException).code==='ENOENT') return null; throw e; }
}
export async function prepareQuestionAudio(text: string) {
  const cached = await readQuestionAudio(text);
  if (cached) return cached;
  const { dir,path } = filename(text);
  const existing = preparing.get(path);
  if (existing) return existing;
  const job = (async () => {
    const response = await vbeeAudio(text,AbortSignal.timeout(45000));
    const data = Buffer.from(await response.arrayBuffer());
    // A stand-in voice or an empty clip would otherwise be replayed under this question forever.
    const provider = response.headers.get('x-tts-provider') || '';
    if (!data.byteLength || (customVoiceUrl() ? !provider.startsWith('custom-') : provider !== 'vbee')) return data;
    await mkdir(dir,{recursive:true});
    const tmp = path+'.'+randomUUID()+'.tmp';
    try { await writeFile(tmp,data); await rename(tmp,path); }
    finally { await rm(tmp,{force:true}); }
    return data;
  })();
  preparing.set(path,job);
  try { return await job; } finally { preparing.delete(path); }
}

