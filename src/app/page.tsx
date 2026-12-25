import { redirect } from "next/navigation";
import { getAdminFromSessionCookie } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const admin = await getAdminFromSessionCookie();
  if (admin) {
    redirect("/dashboard");
  }
  redirect("/login");
}
