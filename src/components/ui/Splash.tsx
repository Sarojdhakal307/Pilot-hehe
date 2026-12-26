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
  const pct = Math.round(Math.max(0, Math.min(1, progress)) * 100);
  return (
    <div className="fixed inset-0 z-50 flex flex-col justify-center overflow-hidden p-6 text-white sm:p-12" style={{ background: "linear-gradient(180deg, #050914 0%, #0a1430 62%, #1a2350 100%)" }}>
      {/* a ridgeline across the foot of the screen, drawn as a single stroke */}
      <svg className="pointer-events-none absolute inset-x-0 bottom-0 h-[38%] w-full" viewBox="0 0 1600 400" preserveAspectRatio="xMidYMax slice" aria-hidden>
        <path d="M0 330 L120 300 L210 318 L330 250 L420 286 L520 214 L600 248 L700 150 L770 196 L850 120 L930 182 L1010 160 L1090 230 L1180 190 L1280 260 L1380 232 L1480 286 L1600 270 L1600 400 L0 400 Z" fill="#0a1128" />
        <path d="M0 330 L120 300 L210 318 L330 250 L420 286 L520 214 L600 248 L700 150 L770 196 L850 120 L930 182 L1010 160 L1090 230 L1180 190 L1280 260 L1380 232 L1480 286 L1600 270" fill="none" stroke="rgba(233,238,248,0.35)" strokeWidth="1.5" />
        <path d="M0 372 L180 352 L360 366 L560 336 L760 360 L960 330 L1160 356 L1360 340 L1600 360 L1600 400 L0 400 Z" fill="#060b1c" />
      </svg>
      <div className="relative mx-auto w-full max-w-md">
        <div className="flex items-center gap-3">
          <span className="grid h-10 w-10 place-items-center rounded-[9px]" style={{ background: "#dc143c" }} aria-hidden>
            <svg viewBox="0 0 24 24" width="24" height="24"><path d="M2 19.5 9 7l3.4 5.6L15 8.5l7 11z" fill="#fff" /></svg>
          </span>
          <h1 className="text-4xl font-black tracking-[-0.035em] sm:text-5xl">Himal <span style={{ color: "#ff4a62" }}>Jet</span></h1>
        </div>
        <div className="mt-10">
          <div className="mb-2 flex items-baseline justify-between gap-4 text-xs" style={{ fontFamily: "var(--mono)" }}>
            <span className="truncate uppercase tracking-[0.14em] text-white/70">{label}</span>
            <span className="tabular-nums text-white/90">{pct}%</span>
          </div>
          <div className="h-[3px] overflow-hidden rounded-full bg-white/10" role="progressbar" aria-label={label} aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
            <div className="h-full rounded-full transition-[width] duration-200" style={{ width: `${Math.max(2, pct)}%`, background: "#ff4a62" }} />
          </div>
        </div>
        <p className="mt-8 max-w-sm text-sm leading-relaxed text-white/65"><span className="mr-2 text-[0.68rem] font-semibold uppercase tracking-[0.14em] text-white/45" style={{ fontFamily: "var(--mono)" }}>Tip</span>{TIPS[tip % TIPS.length]}</p>
      </div>
    </div>
  );
}
