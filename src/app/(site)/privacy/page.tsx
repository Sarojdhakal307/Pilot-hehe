import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Privacy · Himal Jet",
  description: "What Himal Jet stores about you, what the usage statistics contain, and how to turn them off.",
};

export default function Privacy() {
  return (
    <div className="site-page">
      <div className="site-wrap max-w-3xl">
        <p className="site-eyebrow">Privacy</p>
        <h1 className="mt-3 text-4xl font-black tracking-tight sm:text-5xl">What we collect</h1>
        <p className="mt-3 text-[var(--muted)]">Short version: only what the game needs, plus anonymous usage statistics that you can switch off.</p>

        <div className="site-prose mt-10">
          <section>
            <h2>In your browser</h2>
            <p>Your settings, flight history and personal bests are stored in your browser&apos;s local storage. They stay on your device unless you sign in and post a score.</p>
            <p>The usage statistics below use a random visitor ID, also kept in local storage. It isn&apos;t linked to your IP address. Clearing site data resets it.</p>
          </section>

          <section>
            <h2>If you play online or sign in</h2>
            <ul>
              <li><b>Account:</b> your pilot name and, for registered accounts, your email address and a hashed password. Guests have a name only.</li>
              <li><b>Session cookie:</b> keeps you signed in. It is used for nothing else.</li>
              <li><b>Leaderboards:</b> the scores and race times you post, with your pilot name.</li>
              <li><b>Voice chat:</b> it goes directly between players where possible, otherwise through a relay server. It is never recorded.</li>
            </ul>
          </section>

          <section>
            <h2>Usage statistics</h2>
            <p>These help us see which parts of the game people enjoy, where new players get stuck, and how well it runs on different devices. The game sends one small batch about once a minute, never while you are flying, plus one when you close the tab. A batch contains:</p>
            <ul>
              <li>Session start and length, device type (desktop, phone or tablet), browser name, language, and whether you are signed in.</li>
              <li>Which modes you play, the aircraft and paint you fly, and which features you use: hangar, paint customiser, tutorial, multiplayer, voice, crew and formation.</li>
              <li>The names of settings you change. Never their values.</li>
              <li>The onboarding steps you reach: loading finished, menu, first flight, take-off, first landmark or gate.</li>
              <li>Load time, the quality tier, the time spent in each frame-rate band, and whether the game lowered quality on its own.</li>
              <li>Error messages, without stack traces or page addresses.</li>
            </ul>
            <p><b>Never collected:</b> IP addresses (they are used only to limit request rates, and never stored), precise location, your position in the game, chat or voice, or anything you type. A country code may be stored if our hosting provider supplies one.</p>
            <p>For registered accounts, statistics are linked to the account so that a moderator can look into problems. Guests appear only in totals.</p>
            <p>Detailed events are deleted after 30 days. After that, only daily totals remain, such as the number of players per day.</p>
          </section>

          <section>
            <h2>Turning it off</h2>
            <p>In the game, open <b>Settings → Display</b> and switch off <b>Share usage statistics</b>. Nothing more is sent, and anything not yet sent is discarded.</p>
            <p>If your browser sends <b>Do Not Track</b> or <b>Global Privacy Control</b>, statistics are off automatically. The server also ignores any batch sent with those signals.</p>
          </section>
        </div>
      </div>
    </div>
  );
}
