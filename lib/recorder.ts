import { MAX_DURATION, MAX_FILE_BYTES } from "./shared";

export type RecorderPhase = "idle" | "requesting" | "recording" | "paused" | "stopping";
export type RecorderSnapshot = { phase: RecorderPhase; seconds: number; message: string };
type RecorderDependencies = {
  getStream: () => Promise<MediaStream>;
  createRecorder: (stream: MediaStream) => MediaRecorder;
  now: () => number;
  startTimer: (tick: () => void) => ReturnType<typeof setInterval>;
  stopTimer: (timer: ReturnType<typeof setInterval>) => void;
};

function microphoneError(error: unknown) {
  const name = (error as { name?: string })?.name;
  if (name === "NotAllowedError" || name === "SecurityError") return "Microphone access was blocked. Allow microphone access in your browser, then try again.";
  if (name === "NotFoundError") return "No microphone was found. Connect a microphone and try again.";
  if (name === "NotReadableError") return "Your microphone is unavailable. Close other apps using it, then try again.";
  return "Could not start the microphone. Try again or upload a recording instead.";
}

export function createBrowserRecorder(stream: MediaStream) {
  const mimeType = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus", "audio/webm"].find((type) => MediaRecorder.isTypeSupported(type));
  return new MediaRecorder(stream, { ...(mimeType ? { mimeType } : {}), audioBitsPerSecond: 64_000 });
}

/** Owns capture resources and timing independently of React render cycles. */
export class MeetingRecorder {
  private recorder: MediaRecorder | null = null;
  private stream: MediaStream | null = null;
  private chunks: Blob[] = [];
  private bytes = 0;
  private elapsedMs = 0;
  private activeSince: number | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private disposed = false;
  private snapshot: RecorderSnapshot = { phase: "idle", seconds: 0, message: "" };
  private dependencies: RecorderDependencies;

  constructor(private onChange: (snapshot: RecorderSnapshot) => void, private onComplete: (file: File, seconds: number) => void, dependencies: Partial<RecorderDependencies> = {}) {
    this.dependencies = {
      getStream: () => navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true }, video: false }),
      createRecorder: createBrowserRecorder,
      now: () => performance.now(),
      startTimer: (tick) => setInterval(tick, 250),
      stopTimer: (timer) => clearInterval(timer),
      ...dependencies,
    };
  }

  private elapsed() { return this.elapsedMs + (this.activeSince === null ? 0 : this.dependencies.now() - this.activeSince); }
  private publish(phase = this.snapshot.phase, message = this.snapshot.message) {
    this.snapshot = { phase, seconds: Math.min(MAX_DURATION, this.elapsed() / 1000), message };
    if (!this.disposed) this.onChange({ ...this.snapshot });
  }
  private clearTimer() { if (this.timer !== null) this.dependencies.stopTimer(this.timer); this.timer = null; }
  private releaseMicrophone() { this.stream?.getTracks().forEach((track) => track.stop()); this.stream = null; }

  async start() {
    if (this.disposed || this.snapshot.phase !== "idle") return;
    this.elapsedMs = 0; this.activeSince = null; this.chunks = []; this.bytes = 0;
    this.publish("requesting", "Allow microphone access when your browser asks.");
    try {
      const stream = await this.dependencies.getStream();
      if (this.disposed) { stream.getTracks().forEach((track) => track.stop()); return; }
      this.stream = stream;
      const recorder = this.dependencies.createRecorder(stream);
      this.recorder = recorder;
      recorder.ondataavailable = (event) => {
        if (this.disposed || !event.data.size) return;
        this.chunks.push(event.data); this.bytes += event.data.size;
        if (this.bytes >= MAX_FILE_BYTES) this.stop("The recording reached the file size limit.");
        else if (this.elapsed() >= MAX_DURATION * 1000) this.stop("The 150-minute recording limit was reached.");
      };
      recorder.onerror = () => {
        if (!this.disposed) this.stop("Recording was interrupted. Review the captured audio before processing it.");
      };
      recorder.onstop = () => this.complete();
      for (const track of stream.getAudioTracks()) track.addEventListener("ended", () => this.stop("Your microphone disconnected. The captured audio has been saved."), { once: true });
      recorder.start(1000);
      this.activeSince = this.dependencies.now();
      this.publish("recording", "Recording from your microphone.");
      this.timer = this.dependencies.startTimer(() => {
        if (this.elapsed() >= MAX_DURATION * 1000) this.stop("The 150-minute recording limit was reached.");
        else this.publish();
      });
    } catch (error) {
      this.clearTimer(); this.releaseMicrophone(); this.recorder = null;
      this.publish("idle", microphoneError(error));
    }
  }

  pause() {
    if (this.snapshot.phase !== "recording" || !this.recorder || this.recorder.state !== "recording") return;
    try {
      this.recorder.pause();
      this.elapsedMs = this.elapsed(); this.activeSince = null;
      this.publish("paused", "Paused. Resume when you’re ready.");
    } catch { this.stop("The microphone was interrupted. Review the captured audio before processing it."); }
  }

  resume() {
    if (this.snapshot.phase !== "paused" || !this.recorder || this.recorder.state !== "paused") return;
    try {
      this.recorder.resume(); this.activeSince = this.dependencies.now();
      this.publish("recording", "Recording from your microphone.");
    } catch { this.stop("The microphone was interrupted. Review the captured audio before processing it."); }
  }

  stop(message = "Recording ready. Preview it, then create your meeting notes.") {
    if (!this.recorder || !["recording", "paused"].includes(this.snapshot.phase)) return;
    this.elapsedMs = this.elapsed(); this.activeSince = null;
    this.clearTimer(); this.publish("stopping", message);
    try { if (this.recorder.state !== "inactive") this.recorder.stop(); }
    catch { this.complete(); }
    // Final dataavailable/stop events are queued by the recorder; stopping tracks
    // immediately releases microphone access without dropping the final chunk.
    this.releaseMicrophone();
  }

  private complete() {
    if (this.disposed) return;
    this.elapsedMs = this.elapsed(); this.activeSince = null;
    this.clearTimer(); this.releaseMicrophone();
    const mimeType = this.recorder?.mimeType || this.chunks[0]?.type || "audio/webm";
    const blob = new Blob(this.chunks, { type: mimeType });
    this.chunks = []; this.recorder = null;
    const seconds = Math.min(MAX_DURATION, this.elapsedMs / 1000);
    if (!blob.size || seconds < 0.25) { this.publish("idle", "The recording was too short. Record a little longer and try again."); return; }
    if (blob.size > MAX_FILE_BYTES) { this.publish("idle", "The recording exceeded 1 GB. Please record a shorter meeting."); return; }
    const extension = mimeType.includes("mp4") ? "m4a" : mimeType.includes("ogg") ? "ogg" : "webm";
    const filename = `Meeting recording ${new Date().toISOString().replace(/[:.]/g, "-")}.${extension}`;
    this.publish("idle", this.snapshot.phase === "stopping" ? this.snapshot.message : "Microphone capture ended. Review your recording before processing it.");
    this.onComplete(new File([blob], filename, { type: mimeType }), seconds);
  }

  dispose() {
    this.disposed = true; this.clearTimer();
    try { if (this.recorder && this.recorder.state !== "inactive") this.recorder.stop(); }
    finally { this.releaseMicrophone(); this.chunks = []; this.recorder = null; }
  }
}
