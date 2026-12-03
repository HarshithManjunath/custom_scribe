import { z } from "zod";
import { AppError, env } from "./server";
import type { Transcript } from "./shared";

const base = "https://api.sarvam.ai/speech-to-text/job/v1";
export type Job = { jobId: string; uploadUrl: string; size: number; filename: string; storageType: string };
type JobStatus = {
  job_state: string; error_message?: string; failed_files_count?: number;
  job_details?: { state: string; error_message?: string; outputs?: { file_name: string }[] }[];
};

export async function sarvam<T>(path: string, body?: object): Promise<T> {
  const response = await fetch(`${base}${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { "api-subscription-key": env("SARVAM_API_KEY"), "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body), cache: "no-store", signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new AppError(response.status === 429 ? "Sarvam rate limit or credit limit reached. Wait a moment and check your Sarvam balance." : `Sarvam could not complete the request (HTTP ${response.status}). Check your key, credits, and recording format.`, response.status === 429 ? 429 : 502);
  return response.json() as Promise<T>;
}

export function providerUrl(raw: string) {
  const url = new URL(raw);
  const trusted = url.hostname.endsWith(".blob.core.windows.net") || url.hostname === "storage.googleapis.com" || url.hostname.endsWith(".storage.googleapis.com") || /^[a-z0-9.-]+\.s3(?:[.-][a-z0-9-]+)?\.amazonaws\.com$/.test(url.hostname);
  if (url.protocol !== "https:" || url.username || url.password || url.port || !trusted) throw new AppError("Sarvam returned an unsupported storage endpoint.", 502);
  return url;
}

export async function createJob(filename: string, size: number, language: string, diarization: boolean): Promise<Job> {
  const job = await sarvam<{ job_id: string }>("", { job_parameters: {
    model: "saaras:v4", mode: "translate", language_code: language,
    with_diarization: diarization, timestamp_granularity: "segment",
  } });
  const links = await sarvam<{ storage_container_type: string; upload_urls: Record<string, { file_url: string }> }>("/upload-files", { job_id: job.job_id, files: [filename] });
  const uploadUrl = links.upload_urls[filename]?.file_url;
  if (!uploadUrl) throw new AppError("Sarvam did not return an upload URL.", 502);
  providerUrl(uploadUrl);
  return { jobId: job.job_id, uploadUrl, size, filename, storageType: links.storage_container_type };
}

export async function getStatus(job: Job) { return sarvam<JobStatus>(`/${encodeURIComponent(job.jobId)}/status`); }
export async function startJob(job: Job) { return sarvam<JobStatus>(`/${encodeURIComponent(job.jobId)}/start`, {}); }

export async function uploadAudio(job: Job, bytes: ArrayBuffer) {
  const url = providerUrl(job.uploadUrl);
  const headers: Record<string, string> = { "Content-Type": "audio/mpeg" };
  if (job.storageType.startsWith("Azure")) headers["x-ms-blob-type"] = "BlockBlob";
  const response = await fetch(url, { method: "PUT", headers, body: bytes, signal: AbortSignal.timeout(40_000), redirect: "error" });
  if (!response.ok) throw new AppError("Audio upload failed. Retry, or restart the recording if the upload link has expired.", 502);
}

const entry = z.object({ transcript: z.string(), start_time_seconds: z.number(), end_time_seconds: z.number(), speaker_id: z.union([z.string(), z.number()]).nullable().optional() });
const transcriptSchema = z.object({
  transcript: z.string(), language_code: z.string().nullish(),
  diarized_transcript: z.object({ entries: z.array(entry) }).nullish(),
  segments: z.array(z.object({ text: z.string().optional(), transcript: z.string().optional(), start: z.number().optional(), end: z.number().optional(), start_time_seconds: z.number().optional(), end_time_seconds: z.number().optional() })).nullish(),
  timestamps: z.object({ chunks: z.array(z.string()), start_time_seconds: z.array(z.number()), end_time_seconds: z.array(z.number()) }).nullish(),
});

export function normalizeTranscript(raw: unknown): Transcript {
  const parsed = transcriptSchema.safeParse(raw);
  if (!parsed.success) throw new AppError("Sarvam returned an unexpected transcript format.", 502);
  const data = parsed.data;
  if (!data.transcript.trim()) throw new AppError("No speech was found in this recording. Try a recording with clearer audio.", 422);
  const diarized = data.diarized_transcript?.entries;
  let segments = diarized?.map((s) => ({ text: s.transcript, start: s.start_time_seconds, end: s.end_time_seconds, speaker: s.speaker_id == null ? undefined : String(s.speaker_id) })) ?? [];
  if (!segments.length && data.segments?.length) segments = data.segments.map((s) => ({ text: s.text ?? s.transcript ?? "", start: s.start ?? s.start_time_seconds ?? 0, end: s.end ?? s.end_time_seconds ?? 0, speaker: undefined }));
  if (!segments.length && data.timestamps) {
    const timestamps = data.timestamps;
    segments = timestamps.chunks.map((text, i) => ({ text, start: timestamps.start_time_seconds[i] ?? 0, end: timestamps.end_time_seconds[i] ?? 0, speaker: undefined }));
  }
  return { text: data.transcript, language: data.language_code ?? "auto", segments };
}

export async function downloadTranscript(job: Job, status: JobStatus): Promise<Transcript> {
  if (status.failed_files_count || status.job_details?.some((d) => d.state !== "Success")) throw new AppError("Sarvam could not process this audio file. Check that it contains speech and is under two hours.", 422);
  const files = status.job_details?.flatMap((d) => d.outputs?.map((o) => o.file_name) ?? []) ?? [];
  if (!files.length) throw new AppError("Sarvam completed the job without a transcript.", 502);
  const links = await sarvam<{ download_urls: Record<string, { file_url: string }> }>("/download-files", { job_id: job.jobId, files });
  const transcripts: Transcript[] = [];
  for (const file of files) {
    const rawUrl = links.download_urls[file]?.file_url;
    if (!rawUrl) throw new AppError("Sarvam did not return the transcript download.", 502);
    const response = await fetch(providerUrl(rawUrl), { cache: "no-store", redirect: "error", signal: AbortSignal.timeout(20_000) });
    if (!response.ok) throw new AppError("Could not download the English transcript. Retry in a moment.", 502);
    transcripts.push(normalizeTranscript(await response.json()));
  }
  return { text: transcripts.map((t) => t.text).join("\n"), language: transcripts[0].language, segments: transcripts.flatMap((t) => t.segments) };
}
