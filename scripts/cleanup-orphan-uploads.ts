import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";
import { getEnv } from "../src/lib/env";

// Removes files in UPLOAD_DIR that have no matching ImportJob record in the DB.
// Usage:
//   npx tsx scripts/cleanup-orphan-uploads.ts            (dry run)
//   npx tsx scripts/cleanup-orphan-uploads.ts --apply    (delete)

const args = process.argv.slice(2);
const apply = args.includes("--apply");
const olderThanIdx = args.indexOf("--older-than-hours");
const olderThanHours = olderThanIdx >= 0 ? Number(args[olderThanIdx + 1]) : 0;

if (!Number.isFinite(olderThanHours) || olderThanHours < 0) {
  console.error("Invalid --older-than-hours value");
  process.exit(1);
}

async function main() {
  const env = getEnv();
  const uploadDir = path.resolve(env.UPLOAD_DIR);
  const db = new PrismaClient({
    adapter: new PrismaPg({ connectionString: env.DATABASE_URL }),
  });

  try {
    const jobs = await db.importJob.findMany({
      where: { uploadId: { not: null } },
      select: { uploadId: true, filePath: true },
    });
    const knownIds = new Set<string>();
    const knownPaths = new Set<string>();
    for (const job of jobs) {
      if (job.uploadId) knownIds.add(job.uploadId);
      if (job.filePath) knownPaths.add(path.resolve(job.filePath));
    }

    if (!fs.existsSync(uploadDir)) {
      console.log(`Upload directory not found: ${uploadDir}`);
      return;
    }

    const cutoff = Date.now() - olderThanHours * 60 * 60 * 1000;
    const orphans: { full: string; size: number }[] = [];

    for (const entry of fs.readdirSync(uploadDir, { withFileTypes: true })) {
      if (!entry.isFile()) continue;
      const full = path.join(uploadDir, entry.name);
      const base = entry.name.endsWith(".json")
        ? entry.name.slice(0, -".json".length)
        : entry.name;
      if (knownIds.has(base) || knownPaths.has(full) || knownPaths.has(path.join(uploadDir, base))) {
        continue;
      }
      const stat = fs.statSync(full);
      if (stat.mtimeMs > cutoff) continue;
      orphans.push({ full, size: stat.size });
    }

    if (orphans.length === 0) {
      console.log("No orphan files found.");
      return;
    }

    let totalBytes = 0;
    for (const file of orphans) {
      totalBytes += file.size;
      if (apply) {
        fs.unlinkSync(file.full);
        console.log(`Deleted ${file.full}`);
      } else {
        console.log(`[dry-run] Would delete ${file.full}`);
      }
    }
    console.log(
      `${apply ? "Deleted" : "Would delete"} ${orphans.length} file(s), ${(totalBytes / 1024 / 1024).toFixed(2)} MB total.`
    );
    if (!apply) console.log("Re-run with --apply to delete.");
  } finally {
    await db.$disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
