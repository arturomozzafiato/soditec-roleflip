'use client';
import {useEffect,useRef,useState} from 'react';
import {feinVoices,feinVoiceKey,feinVoiceSample,northernFeinVoice} from '@/lib/fein-voices';
export function FeinVoicePicker({sessionId}:{sessionId:string}) {
  const [voice,setVoice]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const media=useRef<HTMLAudioElement|null>(null);
  const url=useRef('');
  const pending=useRef<AbortController|null>(null);
  function stop() {
    pending.current?.abort();
    media.current?.pause();
    if(url.current) URL.revokeObjectURL(url.current);
    url.current='';
  }
  useEffect(()=>{setVoice(northernFeinVoice(localStorage.getItem(feinVoiceKey)) ?? '');return stop;},[]);
  async function preview(){
    stop();
    const controller=new AbortController();
    pending.current=controller;
    setBusy(true);setError('');
    try {
      const response=await fetch('/api/tts',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({sessionId,voice,text:feinVoiceSample}),signal:controller.signal});
      if(!response.ok) throw Error();
      const audio=await response.blob();
      if(controller.signal.aborted)return;
      url.current=URL.createObjectURL(audio);
      media.current=new Audio(url.current);
      await media.current.play();
    } catch {if(!controller.signal.aborted)setError('VBee chưa trả âm thanh cho giọng này.');}
    finally {if(!controller.signal.aborted)setBusy(false);}
  }
  return (
    <div className="rf-voice-picker">
      <label>
        <span>Giọng Fein</span>
        <select
          value={voice}
          onChange={(e) => {
            stop();
            setBusy(false);
            setError('');
            setVoice(e.target.value);
            localStorage.setItem(feinVoiceKey, e.target.value);
          }}
        >
          <option value="">Mặc định</option>
          {feinVoices.map(([code, label]) => (
            <option key={code} value={code}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <button className="rf-voice-preview" type="button" disabled={busy} onClick={() => void preview()}>
        {busy ? 'Đang tạo…' : 'Nghe thử'}
      </button>
      {error && <small role="status">{error}</small>}
    </div>
  );
}
