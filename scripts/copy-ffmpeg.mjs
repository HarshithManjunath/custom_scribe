import { cp, mkdir } from "node:fs/promises";
import { resolve } from "node:path";

const root = process.cwd();
const target = resolve(root, "public/ffmpeg");
await mkdir(target, { recursive: true });
await cp(resolve(root, "node_modules/@ffmpeg/core/dist/esm"), target, { recursive: true });
await cp(resolve(root, "node_modules/@ffmpeg/ffmpeg/dist/esm"), target, { recursive: true });
console.log("FFmpeg browser assets ready.");
