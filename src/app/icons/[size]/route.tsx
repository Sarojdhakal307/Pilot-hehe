import { ImageResponse } from "next/og";
import { IconArt } from "../../iconArt";

export const dynamic = "force-static";
export const dynamicParams = false;

export function generateStaticParams() {
  return [{ size: "192" }, { size: "512" }];
}

export async function GET(_req: Request, ctx: { params: Promise<{ size: string }> }) {
  const n = Number((await ctx.params).size) === 512 ? 512 : 192;
  return new ImageResponse(<IconArt size={n} />, {
    width: n,
    height: n,
    headers: { "Cache-Control": "public, max-age=31536000, immutable" },
  });
}
