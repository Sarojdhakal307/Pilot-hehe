// Shared artwork for the generated app icons: Himalayan peaks, a jet and the flag colours.
export function IconArt({ size }: { size: number }) {
  return (
    <div style={{ width: size, height: size, display: "flex", background: "linear-gradient(160deg, #0b1430 0%, #1d3f8f 60%, #dc143c 140%)" }}>
      <svg width={size} height={size} viewBox="0 0 100 100">
        <path d="M0 78 L22 46 L32 58 L50 24 L64 50 L74 40 L100 78 Z" fill="#e9eef8" />
        <path d="M50 24 L56 36 L50 33 L45 38 Z M22 46 L26 52 L21 50 Z M74 40 L78 47 L73 45 Z" fill="#ffffff" />
        <path d="M0 78 L100 78 L100 100 L0 100 Z" fill="#dc143c" />
        <path d="M30 70 L70 60 L74 61 L62 66 L66 72 L60 72 L55 68 L40 71 Z" fill="#0b1430" stroke="#ffffff" strokeWidth="1.2" />
      </svg>
    </div>
  );
}
