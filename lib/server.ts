import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";

export class AppError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}

export function env(name: string) {
  const value = process.env[name];
  if (!value) throw new AppError(`Configure ${name} in the server environment before continuing.`, 503);
  return value;
}

function secret() {
  const value = env("SESSION_SECRET");
  if (value.length < 32) throw new AppError("SESSION_SECRET must contain at least 32 characters.", 503);
  return createHash("sha256").update(value).digest();
}

export function seal(value: object, purpose: string, seconds = 24 * 3600) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", secret(), iv);
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify({ ...value, purpose, expires: Date.now() + seconds * 1000 })), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString("base64url");
}

export function unseal<T>(token: string, purpose: string): T {
  try {
    const data = Buffer.from(token, "base64url");
    const decipher = createDecipheriv("aes-256-gcm", secret(), data.subarray(0, 12));
    decipher.setAuthTag(data.subarray(12, 28));
    const payload = JSON.parse(Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString());
    if (payload.purpose !== purpose || payload.expires < Date.now()) throw new Error();
    return payload as T;
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError("This session has expired or is invalid. Sign in again or start a new recording.", 401);
  }
}

export function passwordMatches(input: string) {
  const expected = createHash("sha256").update(env("APP_PASSWORD")).digest();
  const actual = createHash("sha256").update(input).digest();
  return timingSafeEqual(actual, expected);
}

export function checkOrigin(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin) return;
  const host = request.headers.get("host") ?? new URL(request.url).host;
  const source = new URL(origin);
  // Next.js may construct an internal localhost URL behind a reverse proxy.
  // The browser-visible Host is the correct authority for same-origin checks.
  if (!["https:", "http:"].includes(source.protocol) || source.host !== host) throw new AppError("Cross-origin requests are not allowed.", 403);
}

export async function requireAuth(request: Request) {
  checkOrigin(request);
  const jar = await cookies();
  const token = jar.get("meeting-session")?.value;
  if (!token) throw new AppError("Sign in with your team password to continue.", 401);
  const payload = unseal<{ passwordVersion: string }>(token, "session");
  if (payload.passwordVersion !== createHash("sha256").update(env("APP_PASSWORD")).digest("hex")) throw new AppError("Your team password changed. Sign in again.", 401);
}

export function passwordVersion() { return createHash("sha256").update(env("APP_PASSWORD")).digest("hex"); }

export function failure(error: unknown) {
  if (error instanceof AppError) return Response.json({ error: error.message }, { status: error.status, headers: { "Cache-Control": "no-store" } });
  if (error instanceof SyntaxError) return Response.json({ error: "Invalid request body." }, { status: 400 });
  // Never return provider responses or presigned URLs in generic errors.
  return Response.json({ error: "The request could not be completed. Check your connection and try again." }, { status: 500 });
}

export async function readJson(request: Request) {
  const text = await request.text();
  if (text.length > 500_000) throw new AppError("Request is too large.", 413);
  return JSON.parse(text);
}
