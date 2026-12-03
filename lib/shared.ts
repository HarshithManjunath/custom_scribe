export const SUMMARY_MODEL = "qwen/qwen3-30b-a3b-instruct-2507";
// 15 minutes of 32 kbps MP3 is ~3.6 MB, below Vercel's 4.5 MB body limit.
export const CHUNK_BYTES = 4_000_000;
export const MAX_FILE_BYTES = 1024 * 1024 * 1024;
export const MAX_DURATION = 150 * 60;
export const PART_SECONDS = 15 * 60;
export const SUMMARY_CHARS = 32_000;
export const EXTENSIONS = ["mp3", "wav", "m4a", "mp4", "webm", "ogg", "flac", "aac", "mov", "mkv"];

export type Segment = { text: string; start: number; end: number; speaker?: string };
export type Transcript = { text: string; language: string; segments: Segment[] };
export type MeetingSummary = {
  title: string;
  overview: string;
  keyPoints: string[];
  decisions: string[];
  actionItems: { task: string; owner: string | null; dueDate: string | null }[];
  openQuestions: string[];
};
export type Part = { token: string; offset: number; name: string; status: "uploaded" | "started" | "complete"; transcript?: Transcript };
export type Meeting = { name: string; title: string; duration: number; model: string; parts: Part[]; prepared: boolean; notes: string[]; summary?: MeetingSummary; cost: number };

export function time(seconds: number) {
  const value = Math.max(0, Math.floor(seconds));
  return [Math.floor(value / 3600), Math.floor(value / 60) % 60, value % 60].map((n) => String(n).padStart(2, "0")).join(":");
}

export function splitText(text: string, size = SUMMARY_CHARS): string[] {
  const chunks: string[] = [];
  let rest = text;
  while (rest.length > size) {
    const boundary = Math.max(rest.lastIndexOf("\n", size), rest.lastIndexOf(" ", size));
    const end = boundary > size / 2 ? boundary : size;
    chunks.push(rest.slice(0, end));
    rest = rest.slice(end).trimStart();
  }
  if (rest.trim()) chunks.push(rest);
  return chunks;
}

export function meetingTranscript(meeting: Meeting): Transcript {
  return {
    text: meeting.parts.map((p) => `[Recording ${time(p.offset)}]\n${p.transcript?.text ?? ""}`).join("\n\n"),
    language: [...new Set(meeting.parts.map((p) => p.transcript?.language).filter(Boolean))].join(", "),
    segments: meeting.parts.flatMap((p, i) => (p.transcript?.segments ?? []).map((s) => ({ ...s, start: s.start + p.offset, end: s.end + p.offset, speaker: s.speaker ? `Part ${i + 1} · Speaker ${s.speaker}` : undefined }))),
  };
}

export function summaryMarkdown(summary: MeetingSummary) {
  const bullets = (items: string[]) => items.length ? items.map((s) => `- ${s}`).join("\n") : "None explicitly identified.";
  return `# ${summary.title}\n\n${summary.overview}\n\n## Key points\n${bullets(summary.keyPoints)}\n\n## Decisions\n${bullets(summary.decisions)}\n\n## Action items\n${bullets(summary.actionItems.map((a) => `${a.task} — Owner: ${a.owner ?? "Not specified"}; Due: ${a.dueDate ?? "Not specified"}`))}\n\n## Open questions\n${bullets(summary.openQuestions)}\n`;
}
