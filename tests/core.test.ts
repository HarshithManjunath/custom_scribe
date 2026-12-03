import { test } from "node:test";
import assert from "node:assert/strict";
import { checkOrigin, seal, unseal } from "../lib/server";
import { normalizeTranscript, providerUrl } from "../lib/sarvam";
import { meetingTranscript, splitText, summaryMarkdown, type Meeting } from "../lib/shared";
import { summarySchema } from "../lib/llm";

process.env.SESSION_SECRET = "unit-tests-only-secret-with-more-than-32-characters";

test("same-origin authentication uses the browser Host behind a local proxy", () => {
  assert.doesNotThrow(() => checkOrigin(new Request("http://localhost:3000/api/auth", { headers: { Host: "127.0.0.1:3000", Origin: "http://127.0.0.1:3000" } })));
  assert.throws(() => checkOrigin(new Request("http://localhost:3000/api/auth", { headers: { Host: "127.0.0.1:3000", Origin: "https://evil.example" } })));
});

test("encrypted capabilities reject tampering, expired tokens, and wrong purpose", () => {
  const token = seal({ jobId: "private-job" }, "job");
  assert.deepEqual(unseal<{ jobId: string }>(token, "job").jobId, "private-job");
  assert(!token.includes("private-job"));
  const changed = Buffer.from(token, "base64url"); changed[30] ^= 1;
  assert.throws(() => unseal(changed.toString("base64url"), "job"));
  assert.throws(() => unseal(token, "session"));
  assert.throws(() => unseal(seal({}, "job", -1), "job"));
});

test("transcript normalization handles diarization, segments and legacy timestamps", () => {
  const diarized = normalizeTranscript({ transcript: "We agreed to launch.", language_code: "ta-IN", diarized_transcript: { entries: [{ transcript: "We agreed to launch.", start_time_seconds: 1, end_time_seconds: 4, speaker_id: 0 }] } });
  assert.equal(diarized.segments[0].speaker, "0");
  assert.equal(diarized.language, "ta-IN");
  assert.equal(normalizeTranscript({ transcript: "Hello", segments: [{ text: "Hello", start: 3, end: 4 }] }).segments[0].start, 3);
  assert.equal(normalizeTranscript({ transcript: "Hello", timestamps: { chunks: ["Hello"], start_time_seconds: [2], end_time_seconds: [5] } }).segments[0].end, 5);
  assert.throws(() => normalizeTranscript({ transcript: " " }));
  assert.throws(() => normalizeTranscript({ unexpected: "shape" }));
});

test("consolidation offsets timestamps and keeps speaker IDs scoped to each part", () => {
  const current: Meeting = { name: "call", title: "call", duration: 9000, model: "test", notes: [], cost: 0, prepared: true, parts: [0, 3600, 7200].map((offset) => ({ offset, token: "token", name: "part", status: "complete", transcript: { text: "Hello", language: "ta-IN", segments: [{ text: "Hello", start: 5, end: 10, speaker: "0" }] } })) };
  const result = meetingTranscript(current);
  assert.equal(result.segments[2].start, 7205);
  assert.equal(result.segments[2].speaker, "Part 3 · Speaker 0");
  assert.equal(result.language, "ta-IN");
});

test("chunking preserves the complete transcript including a final short segment", () => {
  const words = Array.from({ length: 23000 }, (_, i) => `word${i}`).join(" ");
  const chunks = splitText(words);
  assert(chunks.length > 1);
  assert(chunks.every((c) => c.length <= 32000));
  assert.equal(chunks.join(" "), words);
});

test("provider URLs cannot escape expected storage hosts", () => {
  assert.equal(providerUrl("https://example.blob.core.windows.net/file?sig=secret").protocol, "https:");
  for (const url of ["http://example.blob.core.windows.net/f", "https://localhost/f", "https://example.blob.core.windows.net.attacker.com/f", "https://user:pass@example.blob.core.windows.net/f", "https://example.blob.core.windows.net:8888/f"]) assert.throws(() => providerUrl(url));
  assert.equal(providerUrl("https://saas-prod-vistaar-bulk-upload.s3.amazonaws.com/part.mp3").protocol, "https:");
  assert.throws(() => providerUrl("https://example.s3.amazonaws.com.evil.test/file"));
});

test("summary output validation and export preserve absent owners and deadlines", () => {
  const summary = summarySchema.parse({ title: "Review", overview: "The team reviewed the beta.", keyPoints: [], decisions: [], actionItems: [{ task: "Collect feedback", owner: null, dueDate: null }], openQuestions: [] });
  assert(summaryMarkdown(summary).includes("Owner: Not specified; Due: Not specified"));
  assert.throws(() => summarySchema.parse({ ...summary, actionItems: [{ task: "Missing owner and date" }] }));
});
