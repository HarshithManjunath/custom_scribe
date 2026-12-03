import { z } from "zod";
import { AppError, failure, readJson, requireAuth } from "@/lib/server";
import { summarize } from "@/lib/llm";

export const runtime = "nodejs";
export const maxDuration = 60;

const schema = z.object({ text: z.string().trim().min(1).max(120_000), title: z.string().max(200), mode: z.enum(["notes", "final"]) });
export async function POST(request: Request) {
  try {
    await requireAuth(request);
    const parsed = schema.safeParse(await readJson(request));
    if (!parsed.success) throw new AppError("The summary input is empty or too long.");
    return Response.json(await summarize(parsed.data), { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return failure(error); }
}
