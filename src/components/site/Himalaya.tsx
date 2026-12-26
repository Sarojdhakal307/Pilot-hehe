// Layered Himalayan ridgelines for the hero, drawn as SVG on the server (no images to download).

/** Small deterministic PRNG (mulberry32), so the server and every visit draw the same skyline. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * A ridgeline by midpoint displacement between hand-placed control points (x, y in the 1600×900
 * viewBox), so the big shapes are designed and the detail looks like real rock.
 */
function ridge(seed: number, ctrl: Array<[number, number]>, rough: number, depth = 6): string {
  const r = rng(seed);
  let pts = ctrl.map(([x, y]) => [x, y] as [number, number]);
  let amp = rough;
  for (let d = 0; d < depth; d++) {
    const next: Array<[number, number]> = [pts[0]];
    for (let i = 1; i < pts.length; i++) {
      const [x0, y0] = pts[i - 1], [x1, y1] = pts[i];
      // bias upward a little: ridges have sharp tops and soft saddles
      next.push([(x0 + x1) / 2 + (r() - 0.5) * (x1 - x0) * 0.25, (y0 + y1) / 2 + (r() - 0.62) * amp]);
      next.push(pts[i]);
    }
    pts = next;
    amp *= 0.52;
  }
  return `M-20 900 L${pts.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join(" L")} L1620 900 Z`;
}

// far range: the great himals on the right, away from the headline
const FAR = ridge(11, [[-20, 640], [180, 600], [360, 560], [560, 600], [760, 520], [900, 430], [1010, 470], [1130, 330], [1230, 400], [1330, 360], [1460, 450], [1620, 420]], 70);
const MID = ridge(23, [[-20, 650], [140, 590], [330, 640], [520, 590], [700, 650], [880, 580], [1060, 640], [1240, 560], [1420, 620], [1620, 580]], 60);
const NEAR = ridge(37, [[-20, 720], [200, 690], [420, 730], [640, 680], [860, 735], [1080, 690], [1300, 740], [1480, 700], [1620, 720]], 44);
const FRONT = ridge(51, [[-20, 820], [260, 790], [520, 830], [800, 785], [1100, 830], [1380, 795], [1620, 820]], 30);

const STARS = (() => {
  const r = rng(977);
  return Array.from({ length: 90 }, () => ({ x: r() * 1600, y: r() * 380, s: r() * 1.2 + 0.25, o: 0.2 + r() * 0.6 }));
})();

/** Summit markers on the far range: real names and heights, placed on the ridge's designed peaks. */
const MARKS: Array<{ x: number; y: number; name: string; m: number }> = [
  { x: 900, y: 430, name: "CHO OYU", m: 8188 },
  { x: 1130, y: 330, name: "SAGARMATHA", m: 8849 },
  { x: 1330, y: 360, name: "LHOTSE", m: 8516 },
];

export function Himalaya({ className, marks = false }: { className?: string; marks?: boolean }) {
  return (
    <svg className={className} viewBox="0 0 1600 900" preserveAspectRatio="xMidYMax slice" aria-hidden>
      <defs>
        <linearGradient id="hj-sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#050916" />
          <stop offset="0.38" stopColor="#101c47" />
          <stop offset="0.6" stopColor="#2b3564" />
          <stop offset="0.74" stopColor="#8d6676" />
          <stop offset="0.82" stopColor="#f0a274" />
        </linearGradient>
        <radialGradient id="hj-sun" cx="1150" cy="560" r="520" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#ffd2a0" stopOpacity="0.75" />
          <stop offset="0.35" stopColor="#ff9a7a" stopOpacity="0.25" />
          <stop offset="1" stopColor="#ff9a7a" stopOpacity="0" />
        </radialGradient>
        {/* snow by height: white on the summits, fading into blue rock below the snowline */}
        <linearGradient id="hj-far" x1="0" y1="330" x2="0" y2="640" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#fff4ea" />
          <stop offset="0.22" stopColor="#e9dde6" />
          <stop offset="0.42" stopColor="#8c88b4" />
          <stop offset="1" stopColor="#3a3a6c" />
        </linearGradient>
        <linearGradient id="hj-mid" x1="0" y1="540" x2="0" y2="700" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#7b7aa8" />
          <stop offset="0.3" stopColor="#3f4378" />
          <stop offset="1" stopColor="#1e2451" />
        </linearGradient>
        <linearGradient id="hj-near" x1="0" y1="660" x2="0" y2="820" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#25295a" />
          <stop offset="1" stopColor="#11163a" />
        </linearGradient>
        <linearGradient id="hj-mist" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#f0a274" stopOpacity="0" />
          <stop offset="1" stopColor="#f0a274" stopOpacity="0.22" />
        </linearGradient>
      </defs>
      <rect width="1600" height="900" fill="url(#hj-sky)" />
      <g className="hj-stars" fill="#fff">
        {STARS.map((s, i) => <circle key={i} cx={s.x.toFixed(1)} cy={s.y.toFixed(1)} r={s.s.toFixed(2)} opacity={s.o.toFixed(2)} />)}
      </g>
      <rect width="1600" height="900" fill="url(#hj-sun)" />
      <g className="hj-layer hj-far">
        <path d={FAR} fill="url(#hj-far)" />
        <rect y="520" width="1600" height="140" fill="url(#hj-mist)" />
        {marks && MARKS.map((k) => (
          <g key={k.name} className="hj-mark" transform={`translate(${k.x} ${k.y})`}>
            <line x1="0" y1="-14" x2="0" y2="-58" stroke="rgba(255,255,255,0.55)" strokeWidth="1" />
            <circle cx="0" cy="-10" r="2.5" fill="#fff" />
            <text x="7" y="-62" fill="rgba(255,255,255,0.85)" fontSize="13" fontWeight="600" letterSpacing="1.5" fontFamily="ui-monospace, Consolas, monospace">{k.name}</text>
            <text x="7" y="-46" fill="rgba(255,255,255,0.55)" fontSize="12" fontFamily="ui-monospace, Consolas, monospace">{k.m.toLocaleString("en")} m</text>
          </g>
        ))}
      </g>
      <path className="hj-layer hj-mid" d={MID} fill="url(#hj-mid)" />
      <path className="hj-layer hj-near" d={NEAR} fill="url(#hj-near)" />
      <path className="hj-layer hj-front" d={FRONT} fill="#070d1f" />
    </svg>
  );
}

/** A delta-wing fighter seen from above, nose pointing right. */
export function JetGlyph({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 120 60" aria-hidden>
      <path d="M118 30 L84 26 L60 6 L52 6 L62 25 L30 24 L18 14 L12 14 L16 27 L4 28 L4 32 L16 33 L12 46 L18 46 L30 36 L62 35 L52 54 L60 54 L84 34 Z" fill="currentColor" />
      <path d="M96 28.5 L104 29.2 L104 30.8 L96 31.5 Z" fill="#7fd3ff" />
    </svg>
  );
}
