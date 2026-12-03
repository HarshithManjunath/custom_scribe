"use client";

import { useEffect, useRef, useState } from "react";
import { Download, LoaderCircle, Mic, Pause, Play, Square } from "lucide-react";
import { MeetingRecorder, type RecorderSnapshot } from "@/lib/recorder";
import { time } from "@/lib/shared";

export function AudioRecorder({ disabled, selectedFile, onComplete, onActiveChange }: {
  disabled: boolean;
  selectedFile: File | null;
  onComplete: (file: File, seconds: number) => void;
  onActiveChange: (active: boolean) => void;
}) {
  const [snapshot, setSnapshot] = useState<RecorderSnapshot>({ phase: "idle", seconds: 0, message: "" });
  const [supported, setSupported] = useState<boolean | null>(null);
  const [captured, setCaptured] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState("");
  const controller = useRef<MeetingRecorder | null>(null);
  const callbacks = useRef({ onComplete, onActiveChange });
  useEffect(() => { callbacks.current = { onComplete, onActiveChange }; }, [onComplete, onActiveChange]);

  useEffect(() => {
    const available = typeof navigator.mediaDevices?.getUserMedia === "function" && typeof MediaRecorder !== "undefined" && window.isSecureContext;
    setSupported(available);
    if (!available) return;
    controller.current = new MeetingRecorder((state) => {
      setSnapshot(state); callbacks.current.onActiveChange(state.phase !== "idle");
    }, (file, seconds) => { setCaptured(file); callbacks.current.onComplete(file, seconds); });
    return () => { controller.current?.dispose(); controller.current = null; callbacks.current.onActiveChange(false); };
  }, []);

  useEffect(() => {
    if (!captured || captured !== selectedFile) { setPreviewUrl(""); return; }
    const url = URL.createObjectURL(captured); setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [captured, selectedFile]);

  const active = snapshot.phase !== "idle";
  useEffect(() => {
    if (!active) return;
    const beforeUnload = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", beforeUnload);
    return () => window.removeEventListener("beforeunload", beforeUnload);
  }, [active]);

  return <section className={`audio-recorder ${active ? "is-active" : ""}`} aria-label="Microphone recorder">
    <div className="recorder-top"><span className="recorder-icon"><Mic size={18} /></span><div><h3>Record your meeting</h3><p>Capture audio directly from your microphone</p></div><time className={snapshot.phase === "recording" ? "recording-clock" : ""} aria-label={`Recorded time ${time(snapshot.seconds)}`}>{time(snapshot.seconds)}</time></div>
    <div className="recorder-controls">
      {!active ? <button className="secondary" type="button" disabled={disabled || !supported} onClick={() => { setCaptured(null); void controller.current?.start(); }}><Mic size={16} />{previewUrl ? "Record again" : "Start recording"}</button> : <>
        {snapshot.phase === "requesting" || snapshot.phase === "stopping" ? <span className="recorder-wait"><LoaderCircle size={16} className="spin" />{snapshot.phase === "requesting" ? "Waiting for microphone…" : "Saving recording…"}</span> : <>
          <button className="secondary" type="button" onClick={() => snapshot.phase === "paused" ? controller.current?.resume() : controller.current?.pause()}>{snapshot.phase === "paused" ? <Play size={15} /> : <Pause size={15} />}{snapshot.phase === "paused" ? "Resume recording" : "Pause recording"}</button>
          <button className="stop-recording" type="button" onClick={() => controller.current?.stop()}><Square size={13} fill="currentColor" />Stop recording</button>
        </>}
      </>}
    </div>
    <p className="recorder-message" role="status">{supported === false ? "Microphone recording needs a supported browser on HTTPS or localhost. You can still upload a file." : snapshot.message || "Up to 150 minutes. Paused time is excluded. Keep this tab open."}</p>
    {previewUrl && <div className="recording-preview"><audio controls src={previewUrl} aria-label="Preview your microphone recording" preload="metadata" /><a href={previewUrl} download={captured?.name}><Download size={14} />Download recording</a></div>}
  </section>;
}
