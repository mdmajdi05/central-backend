import { z } from "zod";

export const loginSchema = z.object({
  email: z.string().trim().email("Enter a valid email address").toLowerCase(),
  password: z.string().min(1, "Password is required"),
});

export const createTokenSchema = z
  .object({
    name: z.string().trim().min(1, "Token name is required").max(100),
    rateLimitPerMin: z.coerce
      .number()
      .int()
      .min(1, "Must be at least 1")
      .max(10_000, "Must be 10,000 or less")
      .default(120),
    expiresAt: z.preprocess(
      (v) => (v === "" || v === null || v === undefined ? null : v),
      z.string().datetime({ offset: true }).or(z.string().date()).nullable().optional()
    ),
  })
  .strict();

export type LoginInput = z.infer<typeof loginSchema>;
export type CreateTokenInput = z.infer<typeof createTokenSchema>;
