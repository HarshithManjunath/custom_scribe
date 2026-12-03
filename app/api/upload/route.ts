import { AppError, failure, requireAuth, unseal } from "@/lib/server";
import { uploadAudio, type Job } from "@/lib/sarvam";
import { CHUNK_BYTES } from "@/lib/shared";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function PUT(request: Request) {
  try {
    await requireAuth(request);
    const token = request.headers.get("x-job-token");
    if (!token) throw new AppError("Missing recording job.");
    const job = unseal<Job>(token, "job");
    const rawIndex = request.headers.get("x-chunk-index");
    const index = Number(rawIndex);
    const count = Math.ceil(job.size / CHUNK_BYTES);
    if (rawIndex === null || !Number.isInteger(index) || index < 0 || index >= count) throw new AppError("Invalid upload chunk.");
    if (Number(request.headers.get("content-length")) > CHUNK_BYTES) throw new AppError("Upload chunk is too large.", 413);
    const bytes = await request.arrayBuffer();
    const expected = Math.min(CHUNK_BYTES, job.size - index * CHUNK_BYTES);
    if (bytes.byteLength !== expected) throw new AppError("The upload chunk has an unexpected size.");
    await uploadAudio(job, bytes);
    return Response.json({ ok: true });
  } catch (error) { return failure(error); }
}
