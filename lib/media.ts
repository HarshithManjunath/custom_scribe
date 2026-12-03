import { MAX_DURATION, MAX_FILE_BYTES, PART_SECONDS } from "./shared";

export async function mediaDuration(file: File): Promise<number> {
  return new Promise((resolve, reject) => {
    const media = document.createElement("video");
    const url = URL.createObjectURL(file);
    const done = () => { URL.revokeObjectURL(url); media.removeAttribute("src"); media.load(); };
    const timeout = window.setTimeout(() => { done(); reject(new Error("Could not read the recording duration. Try MP4, MP3, M4A or WAV.")); }, 15_000);
    media.preload = "metadata";
    media.onloadedmetadata = () => { clearTimeout(timeout); const duration = media.duration; done(); if (!Number.isFinite(duration) || duration <= 0) reject(new Error("The recording has no readable duration. Convert it to MP4, MP3 or WAV and try again.")); else resolve(duration); };
    media.onerror = () => { clearTimeout(timeout); done(); reject(new Error("This browser cannot read the recording. Try MP4, MP3, M4A or WAV.")); };
    media.src = url;
  });
}

export async function prepareAudio(file: File, duration: number, update: (message: string) => void, signal: AbortSignal) {
  if (file.size > MAX_FILE_BYTES) throw new Error("Choose a recording smaller than 1 GB. For large videos, export the audio first.");
  if (duration > MAX_DURATION + 1) throw new Error("Choose a recording up to 150 minutes long.");
  if (!window.crossOriginIsolated) throw new Error("Audio preparation requires a secure browser context. Use localhost or your HTTPS deployment, and check the cross-origin headers.");
  // Serve the unbundled module worker alongside its dependencies. This avoids
  // bundler-specific rewrites of FFmpeg's dynamic Worker URL.
  const modulePath = "/ffmpeg/index.js";
  const { FFmpeg } = await import(/* webpackIgnore: true */ /* turbopackIgnore: true */ modulePath) as typeof import("@ffmpeg/ffmpeg");
  const ffmpeg = new FFmpeg();
  const stop = () => ffmpeg.terminate();
  signal.addEventListener("abort", stop, { once: true });
  const ext = file.name.split(".").pop()?.toLowerCase() || "media";
  const name = `input.${ext}`;
  try {
    update("Loading the audio processor…");
    await ffmpeg.load({ classWorkerURL: `${location.origin}/ffmpeg/worker.js`, coreURL: `${location.origin}/ffmpeg/ffmpeg-core.js`, wasmURL: `${location.origin}/ffmpeg/ffmpeg-core.wasm` });
    signal.throwIfAborted();
    update("Reading your recording…");
    await ffmpeg.writeFile(name, new Uint8Array(await file.arrayBuffer()));
    const parts: { name: string; bytes: Uint8Array<ArrayBuffer>; offset: number }[] = [];
    // Compressed 15-minute parts fit under Vercel's default request body limit,
    // so uploads work across Sarvam's S3, Azure and Google storage backends.
    for (let offset = 0; offset < duration - 0.05; offset += PART_SECONDS) {
      signal.throwIfAborted();
      const partName = `part-${String(parts.length).padStart(3, "0")}.mp3`;
      update(`Preparing audio ${parts.length + 1} of ${Math.ceil(duration / PART_SECONDS)}…`);
      const code = await ffmpeg.exec(["-ss", String(offset), "-i", name, "-t", String(Math.min(PART_SECONDS, duration - offset)), "-vn", "-ac", "1", "-ar", "16000", "-c:a", "libmp3lame", "-b:a", "32k", partName]);
      if (code !== 0) throw new Error("Could not extract audio from this recording. Try exporting it as MP3, WAV, or MP4 with an audio track.");
      const raw = await ffmpeg.readFile(partName);
      if (typeof raw === "string") throw new Error("Unexpected audio output.");
      if (raw.length > 4_000_000) throw new Error("The prepared audio exceeds the upload limit. Try a shorter recording.");
      parts.push({ name: partName, bytes: new Uint8Array(raw), offset });
      await ffmpeg.deleteFile(partName);
    }
    return parts;
  } finally {
    signal.removeEventListener("abort", stop);
    ffmpeg.terminate();
  }
}
