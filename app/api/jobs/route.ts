import { z } from "zod";
import { AppError, failure, readJson, requireAuth, seal, unseal } from "@/lib/server";
import { createJob, downloadTranscript, getStatus, startJob, type Job } from "@/lib/sarvam";

export const runtime = "nodejs";
export const maxDuration = 60;

const input = z.object({ filename: z.string().regex(/^part-\d{3}\.mp3$/), size: z.number().int().positive().max(4_000_000), language: z.enum(["unknown", "en-IN", "ta-IN"]), diarization: z.boolean() });

export async function POST(request: Request) {
  try {
    await requireAuth(request);
    const parsed = input.safeParse(await readJson(request));
    if (!parsed.success) throw new AppError("Invalid audio part. Choose a recording and try again.");
    const { filename, size, language, diarization } = parsed.data;
    const job = await createJob(filename, size, language, diarization);
    return Response.json({ token: seal(job, "job") }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return failure(error); }
}

export async function PATCH(request: Request) {
  try {
    await requireAuth(request);
    const { token } = await readJson(request);
    if (typeof token !== "string") throw new AppError("Missing recording job.");
    const job = unseal<Job>(token, "job");
    // Starting is recoverable if a previous start succeeded but the response was lost.
    const current = await getStatus(job);
    if (current.job_state === "Accepted") await startJob(job);
    else if (current.job_state === "Failed") throw new AppError("Sarvam could not process this recording. Start a new recording.", 422);
    return Response.json({ ok: true });
  } catch (error) { return failure(error); }
}

export async function PUT(request: Request) {
  try {
    await requireAuth(request);
    const { token } = await readJson(request);
    if (typeof token !== "string") throw new AppError("Missing recording job.");
    const job = unseal<Job>(token, "job");
    const status = await getStatus(job);
    if (status.job_state === "Failed") throw new AppError("Sarvam could not process the audio. Check that the recording contains clear speech, then start again.", 422);
    if (["Completed", "PartiallyCompleted"].includes(status.job_state)) return Response.json({ state: "complete", transcript: await downloadTranscript(job, status) }, { headers: { "Cache-Control": "no-store" } });
    return Response.json({ state: status.job_state }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return failure(error); }
}
