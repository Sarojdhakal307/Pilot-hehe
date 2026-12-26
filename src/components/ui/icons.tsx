// One line-icon set for the game menus and the public site: 24×24 grid, 1.75 stroke, round joins.
// Drawn in code so they match each other, scale with text and need no requests.

export type IconName =
  | "explore" | "race" | "strike" | "dogfight" | "hangar" | "rooms" | "trophy" | "guide" | "history" | "settings"
  | "user" | "play" | "back" | "chevron" | "restart" | "stop" | "close" | "home" | "eye" | "sun" | "map" | "bolt"
  | "plus" | "join" | "runway" | "cloud" | "check" | "star" | "starFill" | "headset" | "peak" | "terrain" | "crew"
  | "radio" | "formation" | "device" | "gauge" | "shield" | "target" | "share" | "pause" | "gear" | "palette" | "dice" | "mic" | "link" | "trash" | "rotate"
  | "camera" | "film" | "download" | "rescue" | "storm";

const P: Record<IconName, React.ReactNode> = {
  // a summit with a snow line
  explore: <><path d="M2.5 19.5 9 8.5l3.2 5.2L15 9.5l6.5 10z" /><path d="m7.2 11.6 1.8 1.4 1.6-1.6" /></>,
  // a chequered gate flag
  race: <><path d="M5 21V4" /><path d="M5 4.5h13l-2.2 4 2.2 4H5" /><path d="M9.5 4.5v8M14 4.5v8M5 8.5h11" opacity=".55" /></>,
  // a gunsight
  strike: <><circle cx="12" cy="12" r="7.5" /><path d="M12 2.5v4M12 17.5v4M2.5 12h4M17.5 12h4" /><circle cx="12" cy="12" r="1" fill="currentColor" /></>,
  // two jets crossing
  dogfight: <><path d="m4 15 6.5-1.5L14 7l1.5.5-1.5 6 4.5 2.5-.5 1.5-5-1L10 20H8.5l1-5L5 16.5z" /><path d="M16 3.5 20.5 8" opacity=".55" /></>,
  // a delta jet seen from above
  hangar: <path d="M12 2.5 13.4 9l7.1 5v1.8l-7.1-2.1-.4 4.6 2.5 2v1.2L12 20.4l-3.5 1.1v-1.2l2.5-2-.4-4.6-7.1 2.1V14l7.1-5z" />,
  rooms: <><circle cx="9" cy="8.5" r="3.2" /><path d="M3 19.5c.6-3.3 3-5.2 6-5.2s5.4 1.9 6 5.2" /><path d="M15.5 5.6a3.2 3.2 0 0 1 0 6M17.6 14.6c1.8.7 3 2.4 3.4 4.9" /></>,
  trophy: <><path d="M7.5 4h9v5a4.5 4.5 0 0 1-9 0z" /><path d="M7.5 6H4.5c0 3 1.3 4.6 3.4 5M16.5 6h3c0 3-1.3 4.6-3.4 5M12 13.5V17M8.5 20.5h7M9.5 17h5v3.5h-5z" /></>,
  guide: <><path d="M4 5.5c2.8-1 5.5-.8 8 1 2.5-1.8 5.2-2 8-1v13c-2.8-1-5.5-.8-8 1-2.5-1.8-5.2-2-8-1z" /><path d="M12 6.5v13" /></>,
  history: <><path d="M3.5 12a8.5 8.5 0 1 0 2.5-6" /><path d="M3.5 4.5V8H7" /><path d="M12 7.5V12l3 2" /></>,
  settings: <><circle cx="12" cy="12" r="3" /><path d="M12 2.8v2.4M12 18.8v2.4M2.8 12h2.4M18.8 12h2.4M5.5 5.5l1.7 1.7M16.8 16.8l1.7 1.7M5.5 18.5l1.7-1.7M16.8 7.2l1.7-1.7" /><circle cx="12" cy="12" r="6.3" /></>,
  user: <><circle cx="12" cy="8.5" r="3.8" /><path d="M4.5 20.5c.8-4 3.7-6.3 7.5-6.3s6.7 2.3 7.5 6.3" /></>,
  play: <path d="M7 4.5v15l12-7.5z" fill="currentColor" stroke="none" />,
  back: <path d="M15 5 8 12l7 7" />,
  chevron: <path d="m9 5 7 7-7 7" />,
  restart: <><path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3" /><path d="M4.5 4v4h4" /></>,
  stop: <rect x="6" y="6" width="12" height="12" rx="1.5" />,
  close: <path d="M6 6l12 12M18 6 6 18" />,
  home: <><path d="M3.5 11 12 4l8.5 7" /><path d="M6 9.5V20h12V9.5" /></>,
  eye: <><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" /><circle cx="12" cy="12" r="2.8" /></>,
  sun: <><circle cx="12" cy="12" r="4" /><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4" /></>,
  map: <><path d="m3.5 6 5.5-2 6 2 5.5-2v14l-5.5 2-6-2-5.5 2z" /><path d="M9 4v14M15 6v14" /></>,
  bolt: <path d="M13 2.5 5 13.5h6l-1 8 8-11h-6z" />,
  plus: <path d="M12 5v14M5 12h14" />,
  join: <><path d="M10 7 15 12l-5 5" /><path d="M15 12H3.5" /><path d="M13 3.5h5.5a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H13" /></>,
  runway: <><path d="M8 21 10 3h4l2 18z" /><path d="M12 6v2M12 11v2M12 16v2" /></>,
  cloud: <path d="M7 18.5a4 4 0 0 1-.6-8 5.5 5.5 0 0 1 10.6-1.3A4.5 4.5 0 0 1 17 18.5z" />,
  // a life ring
  rescue: <><circle cx="12" cy="12" r="8" /><circle cx="12" cy="12" r="3.5" /><path d="m6.3 6.3 3.2 3.2M14.5 14.5l3.2 3.2M17.7 6.3l-3.2 3.2M9.5 14.5l-3.2 3.2" /></>,
  // a cloud with a lightning bolt
  storm: <><path d="M7 15.5a4 4 0 0 1-.6-8 5.5 5.5 0 0 1 10.6-1.3A4.5 4.5 0 0 1 17 15.5" /><path d="m12.5 12-2.5 4.5h3.5L11 21" /></>,
  check: <path d="m4.5 12.5 5 5 10-11" />,
  star: <path d="m12 3.5 2.6 5.4 5.9.8-4.3 4.1 1 5.9L12 16.9l-5.2 2.8 1-5.9-4.3-4.1 5.9-.8z" />,
  starFill: <path d="m12 3.5 2.6 5.4 5.9.8-4.3 4.1 1 5.9L12 16.9l-5.2 2.8 1-5.9-4.3-4.1 5.9-.8z" fill="currentColor" />,
  headset: <><path d="M4 14v-2a8 8 0 0 1 16 0v2" /><rect x="3.5" y="13.5" width="4" height="6.5" rx="1.5" /><rect x="16.5" y="13.5" width="4" height="6.5" rx="1.5" /></>,
  peak: <path d="M3 19.5 10 6l3.5 6.5 2-3 5.5 10z" />,
  terrain: <><path d="M2.5 17 7 11l3 3 4.5-6 7 9" /><path d="M2.5 20.5h19" /></>,
  crew: <><circle cx="8" cy="9" r="2.6" /><circle cx="16" cy="9" r="2.6" /><path d="M3.5 19c.5-2.8 2.2-4.3 4.5-4.3s4 1.5 4.5 4.3M11.5 19c.5-2.8 2.2-4.3 4.5-4.3s4 1.5 4.5 4.3" /></>,
  radio: <><rect x="4" y="9" width="16" height="11" rx="2" /><path d="M8 9 17 4" /><circle cx="9" cy="14.5" r="2" /><path d="M14 13h3M14 16h3" /></>,
  formation: <><path d="m12 4 2 4h-4z" /><path d="m6 11 2 4H4zM18 11l2 4h-4z" /></>,
  device: <><rect x="6.5" y="2.5" width="11" height="19" rx="2" /><path d="M10.5 18.5h3" /></>,
  gauge: <><path d="M4 17a8 8 0 1 1 16 0" /><path d="m12 17 4-5" /><path d="M7 17h0M17 17h0" /></>,
  shield: <path d="M12 3 4.5 6v5.5c0 4.5 3.2 8 7.5 9.5 4.3-1.5 7.5-5 7.5-9.5V6z" />,
  target: <><circle cx="12" cy="12" r="8" /><circle cx="12" cy="12" r="4" /><circle cx="12" cy="12" r="1" fill="currentColor" /></>,
  pause: <path d="M8.5 5v14M15.5 5v14" strokeWidth={2.6} />,
  // landing gear: a strut and wheel
  gear: <><path d="M12 3v9M8 6.5h8" /><circle cx="12" cy="16.5" r="4" /><circle cx="12" cy="16.5" r="1.2" fill="currentColor" /></>,
  palette: <><path d="M12 3.5a8.5 8.5 0 0 0 0 17c1.4 0 2-1 1.6-2.1-.5-1.3.4-2.4 1.7-2.4H18a2.5 2.5 0 0 0 2.5-2.5A8.5 8.5 0 0 0 12 3.5z" /><circle cx="8" cy="11" r="1" fill="currentColor" /><circle cx="11" cy="7.5" r="1" fill="currentColor" /><circle cx="15.5" cy="8.5" r="1" fill="currentColor" /></>,
  dice: <><rect x="4" y="4" width="16" height="16" rx="3" /><circle cx="9" cy="9" r="1.1" fill="currentColor" /><circle cx="15" cy="15" r="1.1" fill="currentColor" /><circle cx="15" cy="9" r="1.1" fill="currentColor" /><circle cx="9" cy="15" r="1.1" fill="currentColor" /></>,
  mic: <><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21" /></>,
  link: <><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1" /><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" /></>,
  trash: <><path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13" /></>,
  rotate: <><rect x="7" y="3" width="10" height="18" rx="2" /><path d="M20.5 14a8 8 0 0 1-4 5.5M3.5 10a8 8 0 0 1 4-5.5" /></>,
  // a camera body and lens
  camera: <><path d="M3.5 8.5a2 2 0 0 1 2-2h2.2L9.3 4h5.4l1.6 2.5h2.2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z" /><circle cx="12" cy="13" r="3.6" /></>,
  // a film strip
  film: <><rect x="4" y="3.5" width="16" height="17" rx="2" /><path d="M8 3.5v17M16 3.5v17M4 8h4M4 12h4M4 16h4M16 8h4M16 12h4M16 16h4" /></>,
  download: <><path d="M12 3.5v11" /><path d="m7.5 10 4.5 4.5 4.5-4.5" /><path d="M4.5 16.5v2.5a1.5 1.5 0 0 0 1.5 1.5h12a1.5 1.5 0 0 0 1.5-1.5v-2.5" /></>,
  share: <><circle cx="6" cy="12" r="2.5" /><circle cx="17.5" cy="6" r="2.5" /><circle cx="17.5" cy="18" r="2.5" /><path d="m8.2 10.8 7-3.6M8.2 13.2l7 3.6" /></>,
};

export function Icon({ name, size = 20, className, style, label }: {
  name: IconName; size?: number | string; className?: string; style?: React.CSSProperties; label?: string;
}) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round"
      className={className} style={{ flex: "none", ...style }} role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      {P[name]}
    </svg>
  );
}
