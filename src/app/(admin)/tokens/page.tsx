import { requireAdminPage } from "@/lib/auth/session";
import { listApiTokens } from "@/server/tokens";
import { TokensManager } from "@/components/tokens-manager";

export const dynamic = "force-dynamic";

export default async function TokensPage() {
  await requireAdminPage();
  const tokens = await listApiTokens();
  return <TokensManager initial={tokens} />;
}
