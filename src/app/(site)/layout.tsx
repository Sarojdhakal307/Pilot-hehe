import Link from "next/link";
import { SiteNav } from "@/components/site/SiteNav";
import { DeveloperCredit } from "@/components/site/Social";

// The root layout locks the body for the full-screen game; the public pages scroll inside .site instead.
export default function SiteLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <div className="site">
      <a href="#main" className="site-skip">Skip to content</a>
      <SiteNav />
      <main id="main">{children}</main>
      <footer className="site-footer">
        <div className="site-wrap grid gap-8 py-12 md:grid-cols-[1.4fr_1fr_1fr]">
          <div>
            <div className="flex items-center gap-2.5 font-black"><span className="site-logo" aria-hidden><svg viewBox="0 0 24 24" width="18" height="18"><path d="M2 19.5 9 7l3.4 5.6L15 8.5l7 11z" fill="currentColor" /></svg></span> Himal Jet</div>
            <p className="mt-3 max-w-sm text-sm text-[var(--muted)]">
              A browser flight game over a real-elevation map of Nepal. No download, no install required. It runs on phones, laptops and desktops.
            </p>
          </div>
          <nav aria-label="Footer" className="grid content-start gap-2 text-sm">
            <span className="site-eyebrow">Explore</span>
            <a href="/play" className="site-footlink">Play</a>
            <Link href="/guide" className="site-footlink">Help & guide</Link>
            <Link href="/leaderboard" className="site-footlink">Leaderboard</Link>
            <Link href="/privacy" className="site-footlink">Privacy</Link>
          </nav>
          <div className="grid content-start gap-2 text-sm text-[var(--muted)]">
            <span className="site-eyebrow">Credits</span>
            <span>
              Elevation: Terrain Tiles on AWS by Mapzen/Tilezen, derived from SRTM (
              <a className="underline" href="https://github.com/tilezen/joerd/blob/master/docs/attribution.md" target="_blank" rel="noreferrer">attribution</a>).
            </span>
            <span>Real Nepal preview: produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved.</span>
            <span>Land cover © ESA WorldCover project 2021, contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium (<a className="underline" href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">CC BY 4.0</a>). Kathmandu Valley ground colour: contains modified Copernicus Sentinel data (2024, 2025, 2026). Rivers, roads and buildings © <a className="underline" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap contributors</a> (ODbL). Live aircraft: <a className="underline" href="https://www.adsb.lol/" target="_blank" rel="noreferrer">adsb.lol</a> (ODbL). Live weather: US Aviation Weather Center.</span>
            <span>The hostile force in combat modes is fictional.</span>
          </div>
        </div>
        <div className="site-wrap">
          <div className="flex flex-wrap items-center justify-between gap-4 border-t border-white/10 py-5 text-xs text-[var(--muted)]">
            <span>© {new Date().getFullYear()} Himal Jet</span>
            <DeveloperCredit />
          </div>
        </div>
      </footer>
    </div>
  );
}
