import type { Metadata } from "next";
import { isAdmin } from "@/server/admin";
import { currentUser } from "@/server/http";
import { dbConfigured, dbReady } from "@/server/db";
import { AdminDashboard } from "@/components/admin/AdminDashboard";

export const metadata: Metadata = {
  title: "Admin · Himal Jet",
  robots: { index: false, follow: false, nocache: true, googleBot: { index: false, follow: false } },
};

export const dynamic = "force-dynamic";

// The custom server already answers 403 to anyone else; this is the second check.
export default async function AdminPage() {
  const ok = dbConfigured() && (await dbReady()) && isAdmin(await currentUser());
  if (!ok) return <main className="p-10 text-white">403 Forbidden</main>;
  return <AdminDashboard />;
}
