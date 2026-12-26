"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

const LINKS: Array<[string, string]> = [
  ["/#modes", "Modes"],
  ["/#features", "Features"],
  ["/guide", "Help & guide"],
  ["/leaderboard", "Leaderboard"],
];

/** Top bar: transparent over the hero, frosted once the page scrolls. */
export function SiteNav() {
  const path = usePathname();
  const [solid, setSolid] = useState(false);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const scroller = document.querySelector(".site");
    if (!scroller) return;
    const on = () => setSolid(scroller.scrollTop > 24);
    on();
    scroller.addEventListener("scroll", on, { passive: true });
    return () => scroller.removeEventListener("scroll", on);
  }, []);

  const active = (href: string) => !href.includes("#") && path === href;

  return (
    <header className={`site-nav ${solid || open ? "is-solid" : ""}`}>
      <div className="site-wrap flex h-16 items-center gap-6">
        <Link href="/" className="flex items-center gap-2.5 font-black tracking-tight" onClick={() => setOpen(false)}>
          <span className="site-logo" aria-hidden><svg viewBox="0 0 24 24" width="18" height="18"><path d="M2 19.5 9 7l3.4 5.6L15 8.5l7 11z" fill="currentColor" /></svg></span>
          <span className="text-lg">Himal Jet</span>
        </Link>
        <nav aria-label="Main" className="ml-auto hidden items-center gap-1 md:flex">
          {LINKS.map(([href, label]) => (
            <Link key={href} href={href} className="site-navlink" aria-current={active(href) ? "page" : undefined}>{label}</Link>
          ))}
        </nav>
        <a href="/play" className="site-btn site-btn-primary ml-auto hidden md:ml-2 md:inline-flex">Play now</a>
        <button type="button" className="site-burger ml-auto md:hidden" aria-label="Menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          <span /><span /><span />
        </button>
      </div>
      {open && (
        <nav aria-label="Main" className="site-wrap grid gap-1 pb-4 md:hidden">
          {LINKS.map(([href, label]) => (
            <Link key={href} href={href} className="site-navlink" onClick={() => setOpen(false)}>{label}</Link>
          ))}
          <a href="/play" className="site-btn site-btn-primary mt-2 justify-center">Play now</a>
        </nav>
      )}
    </header>
  );
}
