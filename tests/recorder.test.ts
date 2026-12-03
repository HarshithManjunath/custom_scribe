import { test } from "node:test";
import assert from "node:assert/strict";
import { MeetingRecorder, type RecorderSnapshot } from "../lib/recorder";
import { MAX_DURATION } from "../lib/shared";

class FakeMediaRecorder {
  state: RecordingState = "inactive";
  mimeType = "audio/webm;codecs=opus";
  ondataavailable: ((event: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  onerror: (() => void) | null = null;
  start() { this.state = "recording"; }
  pause() { this.state = "paused"; }
  resume() { this.state = "recording"; }
  stop() {
    this.state = "inactive";
    // Real MediaRecorder queues the final chunk before its stop event.
    queueMicrotask(() => { this.ondataavailable?.({ data: new Blob(["final audio"], { type: this.mimeType }) }); this.onstop?.(); });
  }
}

function fixture(getStream?: () => Promise<MediaStream>) {
  let now = 0; let tick = () => {}; let timerCleared = false; let tracksStopped = 0;
  const track = Object.assign(new EventTarget(), { stop() { tracksStopped++; } });
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] } as unknown as MediaStream;
  const driver = new FakeMediaRecorder();
  const changes: RecorderSnapshot[] = [];
  const files: { file: File; seconds: number }[] = [];
  const recorder = new MeetingRecorder((snapshot) => changes.push(snapshot), (file, seconds) => files.push({ file, seconds }), {
    getStream: getStream ?? (async () => stream), createRecorder: () => driver as unknown as MediaRecorder,
    now: () => now,
    startTimer: (callback) => { tick = callback; return 1 as unknown as ReturnType<typeof setInterval>; },
    stopTimer: () => { timerCleared = true; },
  });
  return { recorder, driver, changes, files, stream, track, advance: (milliseconds: number) => { now += milliseconds; tick(); }, stopped: () => tracksStopped, cleared: () => timerCleared };
}

test("start/pause/resume/stop preserves final audio and excludes paused time", async () => {
  const f = fixture(); await f.recorder.start();
  assert.equal(f.changes.at(-1)?.phase, "recording");
  f.advance(2000); f.recorder.pause(); f.advance(30000);
  assert.equal(f.changes.at(-1)?.seconds, 2);
  assert.equal(f.changes.at(-1)?.phase, "paused");
  f.recorder.resume(); f.advance(1000); f.recorder.stop();
  assert.equal(f.stopped(), 1);
  assert.equal(f.files.length, 0, "Wait for the recorder's final event before exposing the file");
  await Promise.resolve();
  assert.equal(f.files[0].seconds, 3);
  assert.equal(await f.files[0].file.text(), "final audio");
  assert.match(f.files[0].file.name, /\.webm$/);
  assert.equal(f.changes.at(-1)?.phase, "idle");
  assert(f.cleared());
});

test("stop while paused saves captured time and releases the microphone", async () => {
  const f = fixture(); await f.recorder.start(); f.advance(3000); f.recorder.pause(); f.advance(10000); f.recorder.stop(); await Promise.resolve();
  assert.equal(f.files[0].seconds, 3);
  assert.equal(f.stopped(), 1);
});

test("recording automatically stops at the 150-minute limit", async () => {
  const f = fixture(); await f.recorder.start(); f.advance(MAX_DURATION * 1000 + 10); await Promise.resolve();
  assert.equal(f.files[0].seconds, MAX_DURATION);
  assert.match(f.changes.at(-1)!.message, /150-minute/);
  assert.equal(f.driver.state, "inactive");
});

test("permission denial returns to idle with an actionable message", async () => {
  const f = fixture(async () => { throw new DOMException("Permission denied", "NotAllowedError"); });
  await f.recorder.start();
  assert.equal(f.changes.at(-1)?.phase, "idle");
  assert.match(f.changes.at(-1)!.message, /Allow microphone access/);
  assert.equal(f.files.length, 0);
});

test("unmount during permission prompt stops a stream that resolves later", async () => {
  let resolve!: (stream: MediaStream) => void;
  const pending = new Promise<MediaStream>((done) => { resolve = done; });
  const f = fixture(() => pending);
  const start = f.recorder.start(); f.recorder.dispose(); resolve(f.stream); await start;
  assert.equal(f.stopped(), 1);
  assert.equal(f.driver.state, "inactive");
  assert.equal(f.files.length, 0);
});

test("unmount during recording stops tracks and suppresses stale file callbacks", async () => {
  const f = fixture(); await f.recorder.start(); f.advance(1000); f.recorder.dispose(); await Promise.resolve();
  assert.equal(f.stopped(), 1);
  assert(f.cleared());
  assert.equal(f.files.length, 0);
});

test("a disconnected microphone preserves the partial recording", async () => {
  const f = fixture(); await f.recorder.start(); f.advance(5000); f.track.dispatchEvent(new Event("ended")); await Promise.resolve();
  assert.equal(f.files[0].seconds, 5);
  assert.match(f.changes.at(-1)!.message, /disconnected/);
});

test("very short captures are rejected and a fresh recording can start", async () => {
  const f = fixture(); await f.recorder.start(); f.advance(100); f.recorder.stop(); await Promise.resolve();
  assert.equal(f.files.length, 0);
  assert.match(f.changes.at(-1)!.message, /too short/);
  await f.recorder.start(); f.advance(1000); f.recorder.stop(); await Promise.resolve();
  assert.equal(f.files.length, 1);
  assert.equal(f.files[0].seconds, 1);
});

test("MP4 recorder output keeps the matching M4A filename and MIME type", async () => {
  const f = fixture(); f.driver.mimeType = "audio/mp4"; await f.recorder.start(); f.advance(1000); f.recorder.stop(); await Promise.resolve();
  assert.match(f.files[0].file.name, /\.m4a$/);
  assert.equal(f.files[0].file.type, "audio/mp4");
});
