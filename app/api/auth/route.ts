import { cookies } from "next/headers";
import { AppError, checkOrigin, failure, passwordMatches, passwordVersion, readJson, requireAuth, seal } from "@/lib/server";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try { await requireAuth(request); return Response.json({ authenticated: true }, { headers: { "Cache-Control": "no-store" } }); }
  catch (error) { return failure(error); }
}

export async function POST(request: Request) {
  try {
    checkOrigin(request);
    const { password } = await readJson(request);
    if (typeof password !== "string" || password.length > 512 || !passwordMatches(password)) {
      // A small delay slows casual guessing. Use Vercel Firewall rate limits for distributed protection.
      await new Promise((resolve) => setTimeout(resolve, 800));
      throw new AppError("That password didn't match. Try your team password.", 401);
    }
    const jar = await cookies();
    jar.set("meeting-session", seal({ passwordVersion: passwordVersion() }, "session", 8 * 3600), { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "strict", path: "/", maxAge: 8 * 3600 });
    return Response.json({ authenticated: true });
  } catch (error) { return failure(error); }
}

export async function DELETE(request: Request) {
  try { await requireAuth(request); const jar = await cookies(); jar.delete("meeting-session"); return Response.json({ ok: true }); }
  catch (error) { return failure(error); }
}
