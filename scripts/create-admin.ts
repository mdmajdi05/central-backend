import "dotenv/config";
import readline from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";
import { hashPassword } from "../src/lib/auth/crypto";

const MIN_PASSWORD_LENGTH = 12;

async function promptHidden(question: string): Promise<string> {
  if (!input.isTTY) {
    const rl = readline.createInterface({ input, output });
    try {
      return (await rl.question(question)).trim();
    } finally {
      rl.close();
    }
  }

  return new Promise((resolve) => {
    output.write(question);
    let value = "";
    const wasRaw = input.isRaw;
    input.setRawMode(true);
    input.resume();
    input.setEncoding("utf8");

    const onData = (ch: string) => {
      if (ch === "\r" || ch === "\n" || ch === "\u0004") {
        input.removeListener("data", onData);
        input.setRawMode(wasRaw);
        input.pause();
        output.write("\n");
        resolve(value);
      } else if (ch === "\u0003") {
        input.setRawMode(wasRaw);
        output.write("\n");
        process.exit(1);
      } else if (ch === "\u007f" || ch === "\b") {
        if (value.length > 0) value = value.slice(0, -1);
      } else {
        value += ch;
      }
    };
    input.on("data", onData);
  });
}

async function promptText(question: string): Promise<string> {
  const rl = readline.createInterface({ input, output });
  try {
    return (await rl.question(question)).trim();
  } finally {
    rl.close();
  }
}

async function main() {
  const isReset = process.argv.includes("--reset-password");
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    console.error("ERROR: DATABASE_URL is not set.");
    process.exit(1);
  }

  const db = new PrismaClient({
    adapter: new PrismaPg({ connectionString }),
  });

  try {
    const existing = await db.admin.findFirst({
      select: { id: true, email: true },
    });

    if (isReset) {
      if (!existing) {
        console.error(
          "ERROR: No super-admin exists yet. Run without --reset-password first."
        );
        process.exit(1);
      }

      const password =
        process.env.ADMIN_PASSWORD ??
        (await promptHidden("New password (min 12 chars): "));

      if (password.length < MIN_PASSWORD_LENGTH) {
        console.error(
          `ERROR: Password must be at least ${MIN_PASSWORD_LENGTH} characters.`
        );
        process.exit(1);
      }

      if (!process.env.ADMIN_PASSWORD) {
        const confirm = await promptHidden("Confirm new password: ");
        if (password !== confirm) {
          console.error("ERROR: Passwords do not match.");
          process.exit(1);
        }
      }

      const passwordHash = await hashPassword(password);
      await db.$transaction([
        db.admin.update({
          where: { id: existing.id },
          data: { passwordHash },
        }),
        db.session.deleteMany({
          where: { adminId: existing.id },
        }),
      ]);

      console.log(`Password updated for super-admin (${existing.email}).`);
      return;
    }

    if (existing) {
      console.error(
        `ERROR: A super-admin already exists (${existing.email}). Only one super-admin is allowed.`
      );
      console.error("To change the password, run with --reset-password.");
      process.exit(1);
    }

    const email = (
      process.env.ADMIN_EMAIL ?? (await promptText("Super-admin email: "))
    )
      .trim()
      .toLowerCase();

    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      console.error("ERROR: A valid email address is required.");
      process.exit(1);
    }

    const password =
      process.env.ADMIN_PASSWORD ??
      (await promptHidden("Password (min 12 chars): "));

    if (password.length < MIN_PASSWORD_LENGTH) {
      console.error(
        `ERROR: Password must be at least ${MIN_PASSWORD_LENGTH} characters.`
      );
      process.exit(1);
    }

    if (!process.env.ADMIN_PASSWORD) {
      const confirm = await promptHidden("Confirm password: ");
      if (password !== confirm) {
        console.error("ERROR: Passwords do not match.");
        process.exit(1);
      }
    }

    const passwordHash = await hashPassword(password);
    await db.admin.create({
      data: {
        singleton: true,
        email,
        passwordHash,
      },
    });

    console.log(`Super-admin created successfully (${email}).`);
  } finally {
    await db.$disconnect();
  }
}

main().catch((err) => {
  console.error(
    "ERROR:",
    err instanceof Error ? err.message : "Failed to run create-admin script"
  );
  process.exit(1);
});
