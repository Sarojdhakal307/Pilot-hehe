const TIPS = [
  "Below 300 m above the ground every point is worth five times more.",
  "Fly between mountains to earn Valley Run bonuses.",
  "Stay low without a break to build your combo multiplier.",
  "Sagarmatha (Everest) rises 8,849 m above sea level.",
  "Press C (or the eye button) to change the camera view at any time.",
  "The Kali Gandaki gorge between Dhaulagiri and Annapurna is one of the deepest on Earth.",
];

/** Loading screen; also the server-rendered placeholder before the game bundle arrives. */
export function Splash({ progress, label, tip = 0 }: { progress: number; label: string; tip?: number }) {
  return (
    <div className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-6 p-6 text-center" style={{ background: "radial-gradient(ellipse at 50% 120%, #1d3f8f 0%, #0b1430 55%, #05091a 100%)" }}>
      <svg width="120" height="64" viewBox="0 0 100 54" aria-hidden>
        <path d="M0 50 L22 20 L32 32 L50 2 L64 28 L74 18 L100 50 Z" fill="#e9eef8" />
        <path d="M0 50 L100 50" stroke="#dc143c" strokeWidth="4" />
      </svg>
      <h1 className="text-4xl font-black tracking-tight text-white sm:text-5xl">
        Himal <span style={{ color: "#dc143c" }}>Jet</span>
      </h1>
      <div className="w-full max-w-sm">
        <div className="h-2 overflow-hidden rounded-full bg-white/10" role="progressbar" aria-valuenow={Math.round(progress * 100)} aria-valuemin={0} aria-valuemax={100}>
          <div className="h-full rounded-full transition-[width] duration-200" style={{ width: `${Math.max(3, progress * 100)}%`, background: "linear-gradient(90deg,#dc143c,#2f6fe0)" }} />
        </div>
        <p className="mt-3 text-sm text-white/70">{label}</p>
      </div>
      <p className="max-w-md text-sm text-white/60">Tip: {TIPS[tip % TIPS.length]}</p>
    </div>
  );
}
