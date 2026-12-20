import type { PlaceWorld } from "@/game/engine";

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
  x: number, z: number, headingDeg: number, radiusM: number, hud: string, good: string,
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
): void {
  const w = ctx.canvas.width, h = ctx.canvas.height;
  const ww = img.maxX - img.minX, wh = img.maxZ - img.minZ;
  const k = Math.min(w / ww, h / wh);
  const ox = (w - ww * k) / 2, oy = (h - wh * k) / 2;
  const P = (px: number, pz: number): [number, number] => [ox + (px - img.minX) * k, oy + (pz - img.minZ) * k];
  ctx.clearRect(0, 0, w, h);
  ctx.drawImage(img.canvas, ox, oy, ww * k, wh * k);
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
