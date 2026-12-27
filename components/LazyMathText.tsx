'use client';

import dynamic from 'next/dynamic';

const MathText = dynamic(() => import('./MathText').then((m) => m.MathText));

/** For components on every page: the formula renderer is only downloaded once a formula appears. */
export function LazyMathText({ text }: { text: string }) {
  return /[$\\]/.test(text) ? <MathText text={text} /> : <span className="whitespace-pre-line">{text}</span>;
}
