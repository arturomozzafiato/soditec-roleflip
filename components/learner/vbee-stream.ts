import { computeSpeechEndWaitMs } from '@/lib/speech-turn-detector';

type VoiceCallbacks = {
  onInterim: (text: string) => void;
  onFinal: (text: string) => void;
  onError: (message: string) => void;
  onReady: () => void;
  onSpeechStart?: () => void;
};

export async function startVBeeStream(sessionId: string, callbacks: VoiceCallbacks, signal: AbortSignal) {
  signal.throwIfAborted();
  let microphone: MediaStream | undefined;
  let context: AudioContext | undefined, socket: WebSocket | undefined, node: AudioWorkletNode | undefined;
  let quiet: number | undefined, deadline: number | undefined;
  let active = true, speaking = false, ready = false;
  const finalWords: string[] = [];
  const preReadyFrames: ArrayBuffer[] = [];
  function close() {
    if (!active) return;
    active = false;
    signal.removeEventListener('abort', close);
    window.clearTimeout(deadline);window.clearTimeout(quiet);
    microphone?.getTracks().forEach(track => track.stop());
    node?.disconnect();
    if (context && context.state !== 'closed') void context.close().catch(()=>{});
    if (socket && socket.readyState < WebSocket.CLOSING) socket.close();
  }
  function finish() {
    if (!active) return;
    const words = finalWords.join(' ').trim();
    close();
    if (words) callbacks.onFinal(words);
    else callbacks.onError('Chưa nghe rõ câu trả lời. Bạn có thể thử lại hoặc nhập chữ.');
  }
  function fail() {
    if (!active) return;
    if (finalWords.length) return finish();
    close();callbacks.onError('VBee chưa nhận được âm thanh. Bạn có thể thử lại hoặc nhập chữ.');
  }
  signal.addEventListener('abort', close, { once: true });
  try {
    signal.throwIfAborted();
    context = new AudioContext({ sampleRate:16000 });
    if (context.sampleRate!==16000 || !context.audioWorklet) throw new Error('Thiết bị chưa hỗ trợ mic 16 kHz.');
    const [micStream, , , response] = await Promise.all([
      navigator.mediaDevices.getUserMedia({ audio: {channelCount:1, echoCancellation:true, noiseSuppression:true, autoGainControl:true} }),
      context.resume(),
      context.audioWorklet.addModule('/audio/fein-pcm.js'),
      fetch('/api/vbee/ticket', {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({sessionId}),signal}),
    ]);
    microphone = micStream;
    if (!response.ok) throw new Error('Chưa mở được kết nối VBee.');
    const ticket = await response.json();
    signal.throwIfAborted();
    const url = new URL(ticket.url); url.searchParams.set('ticket',ticket.ticket);
    socket = new WebSocket(url);
    node = new AudioWorkletNode(context, 'fein-pcm');
    const source = context.createMediaStreamSource(microphone);
    const mute = context.createGain(); mute.gain.value = 0;
    source.connect(node); node.connect(mute); mute.connect(context.destination);
    node.port.onmessage = ({data}) => {
      if (!active) return;
      if (!ready || socket?.readyState!==WebSocket.OPEN) {
        if (data instanceof ArrayBuffer) {
          preReadyFrames.push(data);
          if (preReadyFrames.length > 24) preReadyFrames.shift();
        }
        return;
      }
      if (socket.bufferedAmount>64000) return fail();
      socket.send(data);
    };
    socket.onmessage = ({data}) => {
      if (!active) return;
      try {
        const event = JSON.parse(data);
        if (event.type==='ready') {
          ready=true;
          window.clearTimeout(deadline);
          while (preReadyFrames.length > 0 && socket?.readyState===WebSocket.OPEN) {
            const frame = preReadyFrames.shift();
            if (frame) socket.send(frame);
          }
          callbacks.onReady();
          return;
        }
        if ((event.type==='interim' || event.type==='final') && typeof event.text==='string' && event.text.trim()) {
          window.clearTimeout(quiet);
          if (!speaking) {speaking=true;callbacks.onSpeechStart?.();}
          if (event.type==='final') {
            finalWords.push(event.text.trim());
            quiet = window.setTimeout(finish, computeSpeechEndWaitMs(finalWords.join(' '), true));
          }
          callbacks.onInterim(event.type==='final' ? finalWords.join(' ') : [...finalWords,event.text].join(' '));
        } else if (event.type==='end') finish();
        else if (event.type==='error') fail();
      } catch { fail(); }
    };
    socket.onerror = fail;
    socket.onclose = () => { if(active) finish(); };
    deadline = window.setTimeout(fail,9000);
    return { stop() {
      if (!active) return;
      if (ready && socket?.readyState===WebSocket.OPEN) {
        ready=false;
        microphone?.getTracks().forEach(track => track.stop());
        socket.send('done');window.clearTimeout(deadline);deadline=window.setTimeout(finish,4000);
      } else finish();
    }};
  } catch (err) { close();throw err; }
}

