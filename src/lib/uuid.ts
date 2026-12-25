import crypto from "node:crypto";

/**
 * Generates an RFC 9562 UUID v7 string (time-ordered, cryptographically random).
 */
export function uuidv7(): string {
  const bytes = crypto.randomBytes(16);
  const now = BigInt(Date.now());

  // 48-bit big-endian unix timestamp in ms
  bytes[0] = Number((now >> BigInt(40)) & BigInt(0xff));
  bytes[1] = Number((now >> BigInt(32)) & BigInt(0xff));
  bytes[2] = Number((now >> BigInt(24)) & BigInt(0xff));
  bytes[3] = Number((now >> BigInt(16)) & BigInt(0xff));
  bytes[4] = Number((now >> BigInt(8)) & BigInt(0xff));
  bytes[5] = Number(now & BigInt(0xff));

  // version 7
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x70;
  // variant 10
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;

  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}
