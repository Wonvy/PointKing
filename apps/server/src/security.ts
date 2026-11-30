import { createHash, createHmac, randomBytes, randomInt, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

const scryptAsync = promisify(scrypt) as (password: string, salt: string, keylen: number) => Promise<Buffer>;

/** URL-safe random id; 16 bytes = 128 bits, so share links cannot be guessed. */
export function newId(bytes = 16): string {
  return randomBytes(bytes).toString("base64url");
}

export function newPin(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, "0");
}

export function isPin(value: unknown): value is string {
  return typeof value === "string" && /^\d{6}$/.test(value);
}

/** Only a salted scrypt hash of the access code is ever stored. */
export async function hashPin(pin: string): Promise<{ salt: string; hash: string }> {
  const salt = randomBytes(16).toString("base64url");
  const hash = (await scryptAsync(pin, salt, 32)).toString("base64url");
  return { salt, hash };
}

export async function verifyPin(pin: unknown, salt: string, hash: string): Promise<boolean> {
  if (!isPin(pin)) return false;
  const candidate = await scryptAsync(pin, salt, 32);
  const expected = Buffer.from(hash, "base64url");
  return candidate.length === expected.length && timingSafeEqual(candidate, expected);
}

export function sha256(value: string): string {
  return createHash("sha256").update(value).digest("base64url");
}

export function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/** Compact signed token: base64url(JSON) + "." + HMAC. */
export function signToken(payload: object, secret: string): string {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const signature = createHmac("sha256", secret).update(body).digest("base64url");
  return `${body}.${signature}`;
}

export function readToken<T>(token: string | undefined, secret: string): T | null {
  if (!token) return null;
  const [body, signature] = token.split(".");
  if (!body || !signature) return null;
  const expected = createHmac("sha256", secret).update(body).digest("base64url");
  if (!safeEqual(signature, expected)) return null;
  try {
    return JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as T;
  } catch {
    return null;
  }
}
