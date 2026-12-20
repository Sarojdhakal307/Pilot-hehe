import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Himal Jet — Fly over Nepal",
  description: "A fast 3D fighter jet flight game over a real-elevation map of Nepal. Fly low past Everest, Annapurna and the great himals.",
  applicationName: "Himal Jet",
  appleWebApp: { capable: true, title: "Himal Jet", statusBarStyle: "black-translucent" },
  formatDetection: { telephone: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  viewportFit: "cover",
  themeColor: "#0b1430",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" data-ui="nepal" data-hud="green">
      <body>{children}</body>
    </html>
  );
}
