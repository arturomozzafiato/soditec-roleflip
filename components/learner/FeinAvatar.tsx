'use client';

import { useEffect } from 'react';

export function FeinAvatar({ level = 0, small = false }: { level?: number; small?: boolean }) {
  const frame = Math.max(0, Math.min(12, Math.round(level)));
  const mouth = (n: number) => '/fein-avatar/mouths/' + (n === 0 ? 'rest-01' : 'a-' + String(n).padStart(2, '0')) + '.png';
  useEffect(() => {
    if (small) return;
    for (let i = 0; i <= 12; i++) new Image().src = mouth(i);
  }, [small]);
  return (
    <span className={'rf-mascot' + (small ? ' rf-mascot-small' : '')} role="img" aria-label="Fein, linh vật sâu xanh">
      <img className="rf-mascot-base" src="/fein-avatar/layers/base.png" alt="" />
      <img className="rf-mascot-mouth" src={mouth(frame)} alt="" />
    </span>
  );
}
