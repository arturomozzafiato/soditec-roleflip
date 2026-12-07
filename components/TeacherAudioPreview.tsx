'use client';
import { useEffect, useRef, useState } from 'react';
import { Volume2, Square } from 'lucide-react';
import { northernDeviceVoice } from '@/lib/fein-voices';

export default function TeacherAudioPreview({ text }: { text: string }) {
  const [playing, setPlaying] = useState(false);
  const [notice, setNotice] = useState('');
  const audio = useRef<HTMLAudioElement | null>(null);
  const current = useRef<SpeechSynthesisUtterance | null>(null);
  const request = useRef<AbortController | null>(null);
  const objectURL = useRef('');

  function stop() {
    request.current?.abort();
    request.current = null;
    if (audio.current) {
      audio.current.onended = null; audio.current.onerror = null;
      audio.current.pause(); audio.current = null;
    }
    if (objectURL.current) { URL.revokeObjectURL(objectURL.current); objectURL.current = ''; }
    if (current.current) {
      current.current.onend = null; current.current.onerror = null;
      current.current = null; window.speechSynthesis.cancel();
    }
  }

  useEffect(() => {
    setPlaying(false); setNotice('');
    const cancel = () => { stop(); setPlaying(false); };
    document.addEventListener('roleflip-stop-preview', cancel);
    window.speechSynthesis?.getVoices();
    return () => { document.removeEventListener('roleflip-stop-preview', cancel); stop(); };
  }, [text]);

  async function preview() {
    if (playing) { stop(); setPlaying(false); return; }
    document.dispatchEvent(new Event('roleflip-stop-preview'));
    const controller = new AbortController();
    request.current = controller;
    const { signal } = controller;
    setNotice(''); setPlaying(true);
    try {
      let src = '';
      const status = await fetch('/api/teacher/question-audio', { signal, cache:'no-store' });
      if (status.ok && (await status.json()).available) {
        setNotice('Đang tạo giọng đọc…');
        const res = await fetch('/api/teacher/question-audio', { method:'POST', signal, headers:{'Content-Type':'application/json'}, body: JSON.stringify({ text }) });
        if (!res.ok) throw new Error('Chưa tạo được giọng đọc. Hãy thử lại.');
        const blob = await res.blob();
        if (signal.aborted) return;
        src = objectURL.current = URL.createObjectURL(blob);
        setNotice('');
      }
      if (signal.aborted) return;
      if (src) {
        const file = new Audio(src); audio.current=file;
        file.onended=()=>setPlaying(false);
        file.onerror=()=>{setPlaying(false);setNotice('Không thể phát tệp âm thanh.');};
        await file.play(); return;
      }
      const synth = window.speechSynthesis;
      const voice = synth && northernDeviceVoice(synth.getVoices());
      if (!synth || !voice) throw new Error('Chưa có giọng miền Bắc để đọc thử câu này.');
      const line = new SpeechSynthesisUtterance(text); line.lang='vi-VN'; line.voice=voice;
      line.onend=()=>setPlaying(false);
      line.onerror=()=>{setPlaying(false);setNotice('Chưa thể phát câu hỏi trên thiết bị này.');};
      current.current=line;setNotice('Đang dùng giọng tiếng Việt của thiết bị.');synth.speak(line);
    } catch(e) {
      if (!signal.aborted) { setPlaying(false);setNotice(e instanceof Error ? e.message : 'Chưa thể phát âm thanh.'); }
    }
  }
  return <div className="studio-audio"><button type="button" className="btn small" disabled={!text.trim()} onClick={()=>void preview()}>
    {playing ? <Square size={14}/> : <Volume2 size={15}/>} {playing ? 'Dừng phát' : 'Nghe thử câu hỏi'}</button>
    {notice && <small role="status">{notice}</small>}</div>;
}

