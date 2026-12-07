import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { test } from 'node:test';
import { speechChunks } from '../lib/vbee';
import { feinVoices } from '../lib/fein-voices';
import { prepareQuestionAudio, readQuestionAudio } from '../lib/vbee-preview';

test('VBee reads Vietnamese words in chunks within the provider limit', () => {
  const text = 'Học viên giải thích ví dụ trong bài. '.repeat(14).trim();
  const parts = speechChunks(text);
  assert.ok(parts.every(s=>s.length<=300));
  assert.equal(parts.join(' '),text);
});

test('teacher previews deduplicate simultaneous requests and invalidate on text or voice changes', async t => {
  const dir = await mkdtemp(join(tmpdir(),'rf-audio-test-'));
  const settings:Record<string,string> = { ROLEFLIP_DATA_DIR:dir, VBEE_REALTIME_VOICE_CODE:'sg_female_lantrinh_vdts_48k-fhg', VBEE_APP_ID:'unit-test', VBEE_API_TOKEN:'unit-test' };
  const original = Object.fromEntries(Object.keys(settings).map(k=>[k,process.env[k]]));
  Object.assign(process.env,settings);
  let calls=0;
  t.mock.method(globalThis,'fetch', async (_:unknown, init:RequestInit) => {
    calls++;
    assert.equal(JSON.parse(String(init.body)).mode,'sync');
    assert.equal(JSON.parse(String(init.body)).voiceCode,feinVoices[0][0]);
    return new Response(new Uint8Array([0xff,0xfb,0x90,0x00]),{headers:{'Content-Type':'audio/mpeg'}});
  });
  try {
    const [one,two] = await Promise.all([prepareQuestionAudio('Chia đều thế nào?'),prepareQuestionAudio('Chia đều thế nào?')]);
    assert.deepEqual(one,two);
    assert.equal(calls,1);
    assert.deepEqual(await readQuestionAudio('Chia đều thế nào?'),one);
    assert.equal(await readQuestionAudio('Sửa lại câu hỏi.'),null);
    process.env.VBEE_REALTIME_VOICE_CODE=feinVoices[1][0];
    assert.equal(await readQuestionAudio('Chia đều thế nào?'),null);
  } finally {
    for(const [key,value] of Object.entries(original)) { if(value===undefined) delete process.env[key]; else process.env[key]=value; }
    await rm(dir,{recursive:true,force:true});
  }
});

