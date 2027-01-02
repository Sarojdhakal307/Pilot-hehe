import type { PlaceWorld } from "@/game/engine";
import type { MapContact } from "@/game/types";

const FRIEND = "#5fb8ff", ENEMY = "#ff4a3d", LEADER = "#ff2bd6", MISSILE = "#ffa31a";

const TRAFFIC = "#b9d3e4";

function contactColor(c: MapContact): string {
  return c.kind === "traffic" ? TRAFFIC : c.kind === "friend" ? FRIEND : c.kind === "leader" ? LEADER : c.kind === "missile" || c.kind === "threat" ? MISSILE : ENEMY;
}

/** A small arrowhead pointing along `rot` (radians, 0 = up the screen). */
function arrow(ctx: CanvasRenderingContext2D, x: number, y: number, rot: number, size: number, fill: string): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.fillStyle = fill;
  ctx.strokeStyle = "rgba(0,0,0,0.7)";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(0, -size);
  ctx.lineTo(size * 0.75, size * 0.8);
  ctx.lineTo(0, size * 0.35);
  ctx.lineTo(-size * 0.75, size * 0.8);
  ctx.closePath();
  ctx.stroke();
  ctx.fill();
  ctx.restore();
}

export interface MapImage {
  canvas: HTMLCanvasElement;
  minX: number;
  minZ: number;
  maxX: number;
  maxZ: number;
}

/** Heading-up circular minimap around the player. */
export function drawMinimap(
  ctx: CanvasRenderingContext2D, img: MapImage, places: PlaceWorld[], visited: boolean[],
  x: number, z: number, headingDeg: number, radiusM: number, hud: string, good: string, contacts: MapContact[] = [], blink = true,
): void {
  const w = ctx.canvas.width, h = ctx.canvas.height, cx = w / 2, cy = h / 2, R = w / 2 - 2;
  const k = R / radiusM;
  const hr = (headingDeg * Math.PI) / 180;
  ctx.clearRect(0, 0, w, h);
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, R, 0, Math.PI * 2);
  ctx.clip();
  ctx.fillStyle = "#0a1020";
  ctx.fillRect(0, 0, w, h);
  ctx.translate(cx, cy);
  ctx.rotate(-hr);
  ctx.scale(k, k);
  ctx.translate(-x, -z);
  ctx.globalAlpha = 0.9;
  ctx.drawImage(img.canvas, img.minX, img.minZ, img.maxX - img.minX, img.maxZ - img.minZ);
  ctx.restore();

  // range ring
  ctx.strokeStyle = "rgba(255,255,255,0.18)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(cx, cy, R / 2, 0, Math.PI * 2);
  ctx.stroke();

  const cos = Math.cos(-hr), sin = Math.sin(-hr);
  for (let i = 0; i < places.length; i++) {
    const p = places[i];
    const dx = p.x - x, dz = p.z - z;
    let sx = (dx * cos - dz * sin) * k, sy = (dx * sin + dz * cos) * k;
    const d = Math.hypot(sx, sy);
    const outside = d > R - 7;
    if (outside) {
      if (p.kind !== "himal" || visited[i]) continue;
      sx *= (R - 7) / d;
      sy *= (R - 7) / d;
    }
    ctx.fillStyle = visited[i] ? good : p.kind === "himal" ? "#ffd04a" : "#9fd0ff";
    ctx.beginPath();
    if (p.kind === "himal") {
      ctx.moveTo(cx + sx, cy + sy - 5);
      ctx.lineTo(cx + sx + 4.5, cy + sy + 3.5);
      ctx.lineTo(cx + sx - 4.5, cy + sy + 3.5);
    } else ctx.arc(cx + sx, cy + sy, 3, 0, Math.PI * 2);
    ctx.fill();
  }
  // other aircraft: friends blue, enemies red; enemies beyond the range stay pinned to the rim
  for (const c of contacts) {
    const dx = c.x - x, dz = c.z - z;
    let sx = (dx * cos - dz * sin) * k, sy = (dx * sin + dz * cos) * k;
    const d = Math.hypot(sx, sy);
    const col = contactColor(c);
    if (c.kind === "missile" || c.kind === "threat") {
      if (d > R - 4 || (c.kind === "threat" && !blink)) continue;
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.arc(cx + sx, cy + sy, c.kind === "threat" ? 3.5 : 2.2, 0, Math.PI * 2);
      ctx.fill();
      continue;
    }
    if (d > R - 9) {
      if (c.kind === "friend" || c.kind === "traffic") continue;
      // chevron on the rim, pointing out toward the enemy
      sx *= (R - 9) / d;
      sy *= (R - 9) / d;
      arrow(ctx, cx + sx, cy + sy, Math.atan2(sx, -sy), c.kind === "leader" ? 7 : 5.5, col);
      continue;
    }
    arrow(ctx, cx + sx, cy + sy, c.heading - hr, c.kind === "leader" ? 7 : c.kind === "traffic" ? 4 : 5.5, col);
  }
  // north marker
  const nx = cx + Math.sin(-hr) * (R - 9), ny = cy - Math.cos(-hr) * (R - 9);
  ctx.fillStyle = "#ff5a6e";
  ctx.font = "bold 11px system-ui";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("N", nx, ny);
  // player
  ctx.fillStyle = hud;
  ctx.beginPath();
  ctx.moveTo(cx, cy - 8);
  ctx.lineTo(cx + 6, cy + 6);
  ctx.lineTo(cx, cy + 3);
  ctx.lineTo(cx - 6, cy + 6);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = hud;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(cx, cy, R, 0, Math.PI * 2);
  ctx.stroke();
}

/** North-up full map with labels and the Nepal outline. */
export function drawBigMap(
  ctx: CanvasRenderingContext2D, img: MapImage, places: PlaceWorld[], visited: boolean[],
  outline: Array<{ x: number; z: number }>, x: number, z: number, headingDeg: number, names: string[], good: string,
  contacts: MapContact[] = [],
  /** World rectangle to show (default: the whole map). */
  view?: { minX: number; minZ: number; maxX: number; maxZ: number },
): void {
  const w = ctx.canvas.width, h = ctx.canvas.height;
  const v = view ?? img;
  const ww = v.maxX - v.minX, wh = v.maxZ - v.minZ;
  const k = Math.min(w / ww, h / wh);
  const ox = (w - ww * k) / 2, oy = (h - wh * k) / 2;
  const P = (px: number, pz: number): [number, number] => [ox + (px - v.minX) * k, oy + (pz - v.minZ) * k];
  ctx.clearRect(0, 0, w, h);
  // the part of the relief image under the view (source rectangle in image pixels)
  const iw = img.canvas.width / (img.maxX - img.minX), ih = img.canvas.height / (img.maxZ - img.minZ);
  ctx.save();
  ctx.beginPath();
  ctx.rect(ox, oy, ww * k, wh * k);
  ctx.clip();
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(img.canvas, (v.minX - img.minX) * iw, (v.minZ - img.minZ) * ih, ww * iw, wh * ih, ox, oy, ww * k, wh * k);
  ctx.strokeStyle = "rgba(220,20,60,0.95)";
  ctx.lineWidth = 2;
  ctx.setLineDash([6, 4]);
  ctx.beginPath();
  outline.forEach((p, i) => { const [a, b] = P(p.x, p.z); if (i) ctx.lineTo(a, b); else ctx.moveTo(a, b); });
  ctx.closePath();
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.font = `600 ${Math.max(11, Math.round(w / 95))}px system-ui`;
  ctx.textBaseline = "middle";
  places.forEach((p, i) => {
    const [a, b] = P(p.x, p.z);
    ctx.fillStyle = visited[i] ? good : p.kind === "himal" ? "#ffd04a" : "#9fd0ff";
    ctx.beginPath();
    if (p.kind === "himal") { ctx.moveTo(a, b - 7); ctx.lineTo(a + 6, b + 5); ctx.lineTo(a - 6, b + 5); }
    else ctx.arc(a, b, 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "rgba(0,0,0,0.55)";
    const label = names[i] + (visited[i] ? " ✓" : "");
    const tw = ctx.measureText(label).width;
    ctx.fillRect(a + 8, b - 9, tw + 8, 18);
    ctx.fillStyle = "#fff";
    ctx.fillText(label, a + 12, b);
  });
  // other aircraft, with names for jets (bandits get their callsign only when they're leaders)
  ctx.font = `700 ${Math.max(10, Math.round(w / 110))}px system-ui`;
  for (const c of contacts) {
    const [a, b] = P(c.x, c.z);
    const col = contactColor(c);
    if (c.kind === "missile" || c.kind === "threat") {
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.arc(a, b, 2.5, 0, Math.PI * 2);
      ctx.fill();
      continue;
    }
    arrow(ctx, a, b, c.heading, c.kind === "leader" ? 9 : c.kind === "traffic" ? 5 : 7, col);
    if (c.id < 100 || c.kind === "leader") {
      const tw = ctx.measureText(c.name).width;
      ctx.fillStyle = "rgba(0,0,0,0.6)";
      ctx.fillRect(a + 9, b - 8, tw + 8, 16);
      ctx.fillStyle = col;
      ctx.fillText(c.name, a + 13, b);
    }
  }
  ctx.restore();
  const [px, pz] = P(x, z);
  ctx.save();
  ctx.translate(px, pz);
  ctx.rotate((headingDeg * Math.PI) / 180);
  ctx.fillStyle = "#ffffff";
  ctx.strokeStyle = "#000";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(0, -12); ctx.lineTo(8, 9); ctx.lineTo(0, 4); ctx.lineTo(-8, 9); ctx.closePath();
  ctx.stroke();
  ctx.fill();
  ctx.restore();
}
