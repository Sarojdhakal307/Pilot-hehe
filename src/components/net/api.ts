// Typed fetch helpers for the game's own API routes.

export interface ApiUser {
  id: string;
  name: string;
  email: string | null;
  guest: boolean;
  color: number;
}

export interface ApiStats {
  races: number;
  wins: number;
  podiums: number;
  bestTimes: Array<{ course: string; laps: number; timeMs: number }>;
  bestScore: number;
}

/** Verified progress: online play the game server refereed. */
export interface ApiProgress {
  xp: number;
  level: number;
  title: string;
  races: number;
  raceWins: number;
  podiums: number;
  battles: number;
  battleWins: number;
  kills: number;
}

export interface Me {
  /** False when the server runs without a database: multiplayer still works, accounts don't. */
  online: boolean;
  /** Google sign-in is set up on this server. */
  google?: boolean;
  user: ApiUser | null;
  stats: ApiStats | null;
  progress?: ApiProgress | null;
}

export interface BoardRow {
  rank: number;
  userId: string;
  name: string;
  color: number;
  guest: boolean;
  value: number;
  at: string;
}

export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

async function call<T>(path: string, init?: RequestInit & { body?: string }): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      ...init,
      credentials: "same-origin",
      headers: init?.body ? { "content-type": "application/json" } : undefined,
      cache: "no-store",
    });
  } catch {
    throw new ApiError("Can't reach the server. Check your connection.", 0);
  }
  let data: unknown = null;
  try { data = await res.json(); } catch { /* empty body */ }
  if (!res.ok) {
    const msg = (data as { error?: string } | null)?.error ?? `Request failed (${res.status}).`;
    throw new ApiError(msg, res.status);
  }
  return data as T;
}

const post = <T>(path: string, body: unknown) => call<T>(path, { method: "POST", body: JSON.stringify(body ?? {}) });

export const api = {
  me: () => call<Me>("/api/me"),
  guest: (name: string) => post<{ user: ApiUser }>("/api/auth/guest", { name }),
  signup: (name: string, email: string, password: string) => post<{ user: ApiUser }>("/api/auth/signup", { name, email, password }),
  login: (email: string, password: string) => post<{ user: ApiUser }>("/api/auth/login", { email, password }),
  logout: () => post<{ ok: true }>("/api/auth/logout", {}),
  profile: (name: string, color: number) => call<{ user: ApiUser }>("/api/me", { method: "PATCH", body: JSON.stringify({ name, color }) }),
  raceBoard: (course: string, laps: number) => call<{ rows: BoardRow[] }>(`/api/leaderboard?board=race&course=${encodeURIComponent(course)}&laps=${laps}`),
  scoreBoard: (mode: string) => call<{ rows: BoardRow[] }>(`/api/leaderboard?board=score&mode=${encodeURIComponent(mode)}`),
  postTime: (course: string, laps: number, timeMs: number) => post<{ ok: true }>("/api/times", { course, laps, timeMs }),
  postScore: (body: { mode: string; score: number; duration: number; maxSpeed: number; himals: number }) => post<{ ok: true }>("/api/scores", body),
  setTitle: (title: string) => post<{ progress: ApiProgress }>("/api/progress", { title }),
};

export const hex = (c: number) => `#${c.toString(16).padStart(6, "0")}`;
