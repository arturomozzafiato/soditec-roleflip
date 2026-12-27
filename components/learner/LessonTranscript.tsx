'use client';

import { useEffect, useState } from 'react';
import { Captions, ChevronDown, CornerDownLeft } from 'lucide-react';
import { stamp, type Checkpoint } from '@/lib/types';

type Cue = { start: number; end: number; text: string };
function seconds(t: string) {
  return t.split(':').reduce((sum, part) => 60 * sum + Number(part), 0);
}
export function LessonTranscript({ url, at, checkpoints, seek }: {
  url: string; at: number; checkpoints: Checkpoint[]; seek: (time: number) => void;
}) {
  const [segments, setSegments] = useState<Cue[]>([]);
  const [available, setAvailable] = useState(true);
  useEffect(() => {
    const ctrl = new AbortController();
    setAvailable(true);
    setSegments([]);
    void fetch(url, { signal: ctrl.signal }).then(async response => {
      if (!response.ok) throw Error();
      const text = await response.text();
      const cues: Cue[] = [];
      for (const block of text.trim().split(/\r?\n\s*\r?\n/)) {
        const lines = block.split(/\r?\n/);
        const pos = lines.findIndex(line => line.includes(' --> '));
        if (pos < 0) continue;
        const [from, to] = lines[pos].trim().split(/\s+-->\s+/);
        const start = seconds(from), end = seconds(to.split(' ')[0]);
        if (Number.isFinite(start) && Number.isFinite(end)) cues.push({ start, end, text: lines.slice(pos + 1).join(' ') });
      }
      if (!ctrl.signal.aborted) setSegments(cues);
    }).catch(() => { if (!ctrl.signal.aborted) setAvailable(false); });
    return () => ctrl.abort();
  }, [url]);
  return (
    <details className="rf-caption-panel">
      <summary><Captions size={19} /> Lời giảng <span aria-hidden="true"><ChevronDown size={18} /></span></summary>
      {segments.length ? <ol>{segments.map((seg,i) => {
        const cp = checkpoints.find(p => p.at > seg.start && p.at <= seg.end);
        return <li key={i} className={at >= seg.start && at < seg.end ? 'current' : ''}>
          <button type="button" onClick={() => seek(seg.start)} aria-label={'Phát từ ' + stamp(seg.start)}>{stamp(seg.start)}</button>
          <div>{seg.text}{cp && <small><CornerDownLeft size={12}/> {cp.title}</small>}</div>
        </li>;
      })}</ol> : <p>{available ? 'Bài này chưa có lời giảng dạng chữ.' : 'Không tải được lời giảng.'}</p>}
    </details>
  );
}
