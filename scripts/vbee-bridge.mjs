import http from 'node:http';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { WebSocketServer, WebSocket } = require('next/dist/compiled/ws');
const port = Number(process.env.ROLEFLIP_VBEE_PORT || 3168);
const webPort = Number(process.env.PORT || 3167);
const origins = new Set(['http://127.0.0.1:'+webPort, 'http://localhost:'+webPort]);
const secret = process.env.ROLEFLIP_VBEE_BRIDGE_SECRET;
if (!secret || !process.env.VBEE_API_TOKEN || !process.env.VBEE_APP_ID) throw Error('VBee configuration missing.');
const server = http.createServer((_, res) => { res.writeHead(404); res.end(); });
const wss = new WebSocketServer({ noServer: true, maxPayload: 4000, perMessageDeflate: false });
const spent = new Map();
const owners = new Set();
function validate(token) {
  const [data, signature] = String(token || '').split('.');
  const expected = createHmac('sha256', secret).update(data).digest();
  const given = Buffer.from(signature || '', 'base64url');
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  const payload = JSON.parse(Buffer.from(data, 'base64url').toString());
  const now = Date.now();
  for (const [id, expires] of spent) if (expires <= now) spent.delete(id);
  if (!(payload.exp > now && payload.exp <= now+30000) || !payload.id || !payload.owner || spent.has(payload.id) || owners.has(payload.owner)) return null;
  spent.set(payload.id, payload.exp);
  return payload.owner;
}
server.on('upgrade', (request,socket,head) => {
  try {
    if (!origins.has(request.headers.origin) || !request.url.startsWith('/stt?') || owners.size >= 12) return socket.destroy();
    const owner = validate(new URL(request.url,'http://localhost').searchParams.get('ticket'));
    if (!owner) return socket.destroy();
    wss.handleUpgrade(request,socket,head,client=>attach(client,owner));
  } catch { socket.destroy(); }
});
function attach(client,owner) {
  owners.add(owner);
  const url = new URL('wss://api.vbee.vn/v1/stt/realtime');
  url.searchParams.set('token',process.env.VBEE_API_TOKEN);
  url.searchParams.set('appId',process.env.VBEE_APP_ID);
  const upstream = new WebSocket(url, { handshakeTimeout:6500, maxPayload:64000 });
  let ready = false, done = false, closed = false, count = 0;
  const deadline = setTimeout(close,90000);
  const started = Date.now();
  function close() {
    if (closed) return;
    closed = true; clearTimeout(deadline);
    owners.delete(owner);
    if (upstream.readyState !== WebSocket.CLOSED) upstream.terminate();
    if (client.readyState === WebSocket.OPEN) client.close();
  }
  function tell(type,text) { if (client.readyState===WebSocket.OPEN) client.send(JSON.stringify({type,text})); }
  upstream.on('open',()=>upstream.send(JSON.stringify({ type:'STREAMING_CONFIG',config:{sampleRateHertz:16000,sampleSizeByte:2,channel:1,interimResults:true,vadConfig:{noInputTimeoutMs:10000,speechCompleteTimeoutMs:2100}} })));
  upstream.on('message', raw=>{
    try {
      const event=JSON.parse(String(raw));
      if (event.type==='READY') { ready = true; tell('ready'); }
      if (event.type==='INTERIM_RESULT' && event.text) tell('interim',event.text);
      if (event.type==='FINAL_RESULT' && event.text && event.status!=='FAILURE' && event.speechType!=='no-speech') tell('final',event.text);
      if (event.type==='STREAM_END') {tell('end');close();}
      if (event.type==='ERROR') {tell('error');close();}
    } catch { close(); }
  });
  client.on('message',(chunk,isBinary)=>{
    if (!ready || done || upstream.readyState !== WebSocket.OPEN) return;
    if (!isBinary && String(chunk)==='done') {done=true;upstream.send(JSON.stringify({type:'DONE'}));return;}
    if (!isBinary || chunk.length!==3200 || ++count > (Date.now()-started)/100+20) return close();
    upstream.send(JSON.stringify({type:'AUDIO_CHUNK',audioContent:chunk.toString('base64')}));
  });
  upstream.on('error',()=>{tell('error');close();});
  upstream.on('close',close);client.on('error',close);client.on('close',close);
}
server.on('error', err=> {console.error('RoleFlip: không mở được cổng VBee ('+err.code+').'); process.exit(1);});
server.listen(port,'127.0.0.1');

