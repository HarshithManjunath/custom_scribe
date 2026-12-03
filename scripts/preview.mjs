// Verification helper: credentials arrive through hidden stdin, never in command
// arguments or files. They remain only in this process and its child.
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { randomBytes } from "node:crypto";

if (process.stdin.isTTY) process.stdin.setRawMode(true);
console.log("Ready for preview environment JSON on stdin (input is hidden).");
const rl = createInterface({ input: process.stdin, terminal: false });
rl.once("line", (line) => {
  rl.close();
  if (process.stdin.isTTY) process.stdin.setRawMode(false);
  let supplied;
  try { supplied = JSON.parse(line); } catch { console.error("Invalid environment JSON."); process.exit(1); }
  const env = { ...process.env, APP_PASSWORD: "preview-only-password", SESSION_SECRET: randomBytes(32).toString("hex"), ...supplied };
  const child = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1"], { env, stdio: ["ignore", "inherit", "inherit"] });
  process.on("SIGINT", () => child.kill());
  process.on("SIGTERM", () => child.kill());
  child.on("exit", (code) => process.exit(code ?? 0));
});
