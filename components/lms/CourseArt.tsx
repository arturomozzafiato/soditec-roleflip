import type { ReactNode } from 'react';

const label = { fill: '#fff', stroke: 'none', textAnchor: 'middle' as const, fontWeight: 700 };
const strong = { fill: '#fff', stroke: 'none' };

function Node({ x, y, children, on = false }: { x: number; y: number; children: ReactNode; on?: boolean }) {
  return (
    <>
      <circle cx={x} cy={y} r={12} fill={on ? '#f2b705' : '#1c5590'} stroke={on ? '#f2b705' : '#fff'} />
      <text x={x} y={y + 4} {...label} fill={on ? '#072847' : '#fff'} fontSize={11}>
        {children}
      </text>
    </>
  );
}

function tree() {
  return (
    <>
      <path d="M160 60 L118 88 M160 60 L202 88 M118 88 L96 118 M118 88 L140 118 M202 88 L224 118" />
      <path d="M160 60 L118 88 L140 118" stroke="#f2b705" strokeWidth={3} />
      <Node x={160} y={58} on>8</Node>
      <Node x={118} y={88} on>3</Node>
      <Node x={202} y={88}>10</Node>
      <Node x={96} y={118}>1</Node>
      <Node x={140} y={118} on>6</Node>
      <Node x={224} y={118}>14</Node>
    </>
  );
}

function network() {
  const left = [62, 90, 118];
  const middle = [50, 77, 104, 131];
  return (
    <>
      <g strokeOpacity={0.4} strokeWidth={1.2}>
        {left.flatMap((a) => middle.map((b) => <path key={`${a}-${b}`} d={`M104 ${a} L160 ${b}`} />))}
        {middle.flatMap((a) => [76, 104].map((b) => <path key={`${a}-${b}-r`} d={`M160 ${a} L216 ${b}`} />))}
      </g>
      <g fill="#164e87">
        {left.map((y) => <circle key={y} cx={104} cy={y} r={8} />)}
        {middle.map((y) => <circle key={y} cx={160} cy={y} r={8} />)}
        <circle cx={216} cy={76} r={9} fill="#f2b705" stroke="#f2b705" />
        <circle cx={216} cy={104} r={9} />
      </g>
    </>
  );
}

function matrix() {
  const rows = [
    ['2', '1'],
    ['0', '3'],
  ];
  return (
    <>
      <path d="M104 62 h-8 v58 h8 M156 62 h8 v58 h-8 M188 62 h-7 v58 h7 M210 62 h7 v58 h-7" strokeWidth={2.4} />
      {rows.map((row, r) =>
        row.map((v, c) => (
          <text key={`${r}${c}`} x={115 + c * 30} y={84 + r * 27} {...label} fontSize={18}>
            {v}
          </text>
        )),
      )}
      <text x={199} y={84} {...label} fontSize={18} fill="#f2b705">x</text>
      <text x={199} y={111} {...label} fontSize={18} fill="#f2b705">y</text>
    </>
  );
}

function workflow() {
  return (
    <>
      <path d="M122 88 C142 88 140 64 162 64 M122 88 C142 88 140 114 162 114 M196 64 C216 64 214 88 230 88 M196 114 C216 114 214 88 230 88" strokeWidth={2.4} />
      <g fill="rgba(255,255,255,0.16)">
        <rect x={86} y={70} width={36} height={36} rx={10} fill="#f2b705" stroke="#f2b705" />
        <rect x={162} y={47} width={34} height={34} rx={10} />
        <rect x={162} y={97} width={34} height={34} rx={10} />
        <circle cx={244} cy={88} r={14} />
      </g>
      <path d="M106 77 l-9 13 h7 l-2 10 l10 -14 h-7 z" fill="#072847" stroke="none" />
      <path d="M171 60 h16 M171 68 h10 M172 114 l5 5 l10 -11 M238 88 l5 5 l8 -10" strokeWidth={2.4} />
    </>
  );
}

function code() {
  return (
    <>
      <rect x={88} y={46} width={144} height={88} rx={10} fill="rgba(5,20,38,0.5)" />
      <path d="M88 64 h144" strokeOpacity={0.5} />
      <circle cx={99} cy={55} r={2.6} {...strong} />
      <circle cx={108} cy={55} r={2.6} {...strong} />
      <circle cx={117} cy={55} r={2.6} {...strong} />
      <g strokeWidth={4}>
        <path d="M100 78 h24" stroke="#7dd3fc" />
        <path d="M132 78 h38" />
        <path d="M112 92 h30" stroke="#f2b705" />
        <path d="M150 92 h50" />
        <path d="M112 106 h48" />
        <path d="M100 120 h16" stroke="#7dd3fc" />
      </g>
    </>
  );
}

function kana() {
  return (
    <>
      {['あ', 'い', 'う'].map((char, i) => (
        <g key={char}>
          <rect x={82 + i * 54} y={62} width={48} height={48} rx={8} fill={i ? 'rgba(255,255,255,0.12)' : '#f2b705'} stroke={i ? '#fff' : '#f2b705'} />
          <text x={106 + i * 54} y={97} {...label} fill={i ? '#fff' : '#072847'} fontSize={30}>
            {char}
          </text>
        </g>
      ))}
    </>
  );
}

function exam() {
  const picked = [1, 0, 2];
  return (
    <>
      <rect x={100} y={44} width={92} height={92} rx={8} fill="rgba(255,255,255,0.14)" />
      {picked.map((on, r) => (
        <g key={r}>
          <path d={`M111 ${66 + r * 25} h18`} strokeWidth={3} />
          {[0, 1, 2].map((c) => (
            <circle key={c} cx={144 + c * 16} cy={66 + r * 25} r={5.5} fill={c === on ? '#f2b705' : 'none'} stroke={c === on ? '#f2b705' : '#fff'} />
          ))}
        </g>
      ))}
      <circle cx={214} cy={62} r={17} fill="#0b3b66" />
      <path d="M214 52 v10 l7 5" strokeWidth={2.4} />
    </>
  );
}

function motif(number: string): ReactNode {
  const id = number.toLowerCase();
  if (id.includes('dsa') || id.includes('it3011')) return tree();
  if (id.includes('n8n')) return workflow();
  if (id.includes('ftn')) return code();
  if (id.includes('jp')) return kana();
  if (id.includes('thi')) return exam();
  if (id.startsWith('mi')) return matrix();
  if (id.includes('ai')) return network();
  return (
    <text x={160} y={98} {...label} fontSize={number.length > 9 ? 22 : 30}>
      {number}
    </text>
  );
}

/** The picture on the cover of a course without its own image: something from the subject instead of an empty card. */
export default function CourseArt({ number }: { number: string }) {
  return (
    <svg
      className="sd-course-art-motif"
      viewBox="0 0 320 180"
      preserveAspectRatio="xMidYMid slice"
      fill="none"
      stroke="#fff"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {motif(number)}
    </svg>
  );
}
