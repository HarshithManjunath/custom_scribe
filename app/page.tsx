"use client";

import { useEffect, useRef, useState } from "react";
import { AudioLines, Check, ChevronDown, CircleHelp, Clock3, Download, FileAudio2, FileText, Globe2, Headphones, Layers3, ListChecks, LoaderCircle, LockKeyhole, LogOut, Play, Plus, ShieldCheck, Sparkles, UploadCloud, X } from "lucide-react";
import { CHUNK_BYTES, EXTENSIONS, MAX_FILE_BYTES, SUMMARY_MODEL, meetingTranscript, splitText, summaryMarkdown, time, type Meeting, type MeetingSummary, type Transcript } from "@/lib/shared";
import { mediaDuration, prepareAudio } from "@/lib/media";
import { AudioRecorder } from "./components/audio-recorder";

const storageKey = "minute-current-meeting-v1";
const sample: MeetingSummary = {
  title: "Product sync: a clearer path to launch",
  overview: "The team reviewed launch readiness, aligned on the onboarding experience, and agreed to prioritize the core product flow before expanding the beta.",
  keyPoints: ["Keep the first-time experience focused on one clear path to value.", "Use feedback from the current beta group to guide the next iteration.", "Review support coverage before inviting the next group of users."],
  decisions: ["Prioritize onboarding improvements for the next release.", "Keep the beta invite-only until the readiness review."],
  actionItems: [{ task: "Share the updated onboarding prototype", owner: "Priya", dueDate: "Friday" }, { task: "Prepare a summary of beta feedback", owner: "Arjun", dueDate: "Before the next sync" }],
  openQuestions: ["What level of support coverage is needed for the expanded beta?"],
};
const stages = ["Prepare audio", "Upload", "Translate", "Summarize"];

function save(meeting: Meeting) {
  try { sessionStorage.setItem(storageKey, JSON.stringify(meeting)); }
  catch { /* Downloads still work if browser storage is full or disabled. */ }
}

function exportFile(name: string, text: string, type = "text/plain") {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement("a"); link.href = url; link.download = name; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 500);
}

function Summary({ value }: { value: MeetingSummary }) {
  return <div className="summary-content">
    <section className="overview"><div className="section-label"><Sparkles size={16} /> AT A GLANCE</div><p>{value.overview}</p></section>
    <section><h3><ListChecks size={19} /> Key takeaways</h3>{value.keyPoints.length ? <ul className="takeaways">{value.keyPoints.map((s, i) => <li key={i}>{s}</li>)}</ul> : <p className="muted">No key points identified.</p>}</section>
    <section><h3><Check size={19} /> Decisions made <span className="count">{value.decisions.length}</span></h3>{value.decisions.length ? <ul className="decision-list">{value.decisions.map((s, i) => <li key={i}><span className="check-dot"><Check size={12} /></span>{s}</li>)}</ul> : <p className="muted">No explicit decisions recorded.</p>}</section>
    <section><h3><Layers3 size={18} /> Action items <span className="count">{value.actionItems.length}</span></h3>{value.actionItems.length ? <div className="action-list">{value.actionItems.map((item, i) => <div className="action" key={i}><span className="empty-check" /><div><p>{item.task}</p><span className="action-meta">{item.owner ?? "Owner not specified"}<span>·</span>{item.dueDate ?? "No deadline given"}</span></div></div>)}</div> : <p className="muted">No explicit action items recorded.</p>}</section>
    {value.openQuestions.length > 0 && <section><h3><CircleHelp size={18} /> Open questions</h3><ul className="takeaways">{value.openQuestions.map((s, i) => <li key={i}>{s}</li>)}</ul></section>}
  </div>;
}

export default function Home() {
  const [auth, setAuth] = useState<"checking" | "yes" | "no">("checking");
  const [password, setPassword] = useState("");
  const [loginBusy, setLoginBusy] = useState(false);
  const [error, setError] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [duration, setDuration] = useState<number | null>(null);
  const [reading, setReading] = useState(false);
  const [recordingActive, setRecordingActive] = useState(false);
  const [recorderVersion, setRecorderVersion] = useState(0);
  const [title, setTitle] = useState("");
  const [language, setLanguage] = useState("unknown");
  const [diarization, setDiarization] = useState(true);
  const [meeting, setMeeting] = useState<Meeting | null>(null);
  const [busy, setBusy] = useState(false);
  const [stage, setStage] = useState(-1);
  const [status, setStatus] = useState("");
  const [progress, setProgress] = useState(0);
  const [tab, setTab] = useState("summary");
  const [dragging, setDragging] = useState(false);
  const [showHelp, setShowHelp] = useState(false);
  const [demo, setDemo] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const abort = useRef<AbortController | null>(null);
  const fileSequence = useRef(0);

  useEffect(() => {
    fetch("/api/auth").then(async (r) => { const data = await r.json(); setAuth(r.ok ? "yes" : "no"); if (r.status === 503) setError(data.error); }).catch(() => { setAuth("no"); setError("Could not connect to the app. Refresh to try again."); });
    try { const raw = sessionStorage.getItem(storageKey); if (raw) { const saved = JSON.parse(raw) as Meeting; if (Array.isArray(saved.parts) && typeof saved.name === "string") { setMeeting(saved); setTitle(saved.title); } } } catch { sessionStorage.removeItem(storageKey); }
    return () => abort.current?.abort();
  }, []);

  async function api(path: string, options: RequestInit = {}, signal?: AbortSignal) {
    const response = await fetch(path, { ...options, signal, headers: { "Content-Type": "application/json", ...options.headers } });
    const body = await response.json().catch(() => ({ error: `Request failed (HTTP ${response.status}).` }));
    if (!response.ok) { if (response.status === 401) setAuth("no"); throw new Error(body.error || "The request failed. Try again."); }
    return body;
  }

  async function login(event: React.FormEvent) {
    event.preventDefault(); setError(""); setLoginBusy(true);
    try { await api("/api/auth", { method: "POST", body: JSON.stringify({ password }) }); setPassword(""); setAuth("yes"); }
    catch (e) { setError((e as Error).message); } finally { setLoginBusy(false); }
  }

  async function selectFile(selected?: File, recordedSeconds?: number) {
    if (!selected || busy || (recordingActive && recordedSeconds === undefined)) return;
    const sequence = ++fileSequence.current;
    setError(""); setDuration(null); setFile(null); setReading(true); setDemo(false);
    try {
      if (!EXTENSIONS.includes(selected.name.split(".").pop()?.toLowerCase() ?? "")) throw new Error("Choose an audio or video file: MP3, WAV, M4A, MP4, WebM, OGG, FLAC, AAC, MOV, or MKV.");
      if (selected.size > MAX_FILE_BYTES) throw new Error("Choose a file up to 1 GB. Export audio from larger videos first.");
      // MediaRecorder WebM files often have no finite duration metadata. Use
      // the capture clock (excluding pauses) for recordings made in this app.
      const length = recordedSeconds ?? await mediaDuration(selected);
      if (sequence !== fileSequence.current) return;
      if (!Number.isFinite(length) || length <= 0) throw new Error("This recording has no readable duration. Please try again.");
      if (length > 9001) throw new Error("This recording is longer than 150 minutes. Split it before uploading.");
      setFile(selected); setDuration(length); setTitle(selected.name.replace(/\.[^.]+$/, "").replace(/[_-]/g, " ").slice(0, 200));
    } catch (e) { if (sequence === fileSequence.current) setError((e as Error).message); }
    finally { if (sequence === fileSequence.current) setReading(false); }
  }

  function updateMeeting(value: Meeting) { setMeeting({ ...value, parts: [...value.parts] }); save(value); }

  async function finishRecording(current: Meeting, signal: AbortSignal) {
    setStage(2); setProgress(0);
    for (const part of current.parts) {
      if (part.status !== "uploaded") continue;
      setStatus("Starting transcription jobs…");
      await api("/api/jobs", { method: "PATCH", body: JSON.stringify({ token: part.token }) }, signal);
      part.status = "started"; updateMeeting(current);
    }
    for (let i = 0; i < current.parts.length; i++) {
      const part = current.parts[i];
      if (part.status === "complete") continue;
      if (part.status === "uploaded") { await api("/api/jobs", { method: "PATCH", body: JSON.stringify({ token: part.token }) }, signal); part.status = "started"; updateMeeting(current); }
      const deadline = Date.now() + 45 * 60 * 1000;
      while (true) {
        signal.throwIfAborted();
        setStatus(`Transcribing & translating part ${i + 1} of ${current.parts.length} to English…`);
        const result = await api("/api/jobs", { method: "PUT", body: JSON.stringify({ token: part.token }) }, signal);
        if (result.state === "complete") { part.transcript = result.transcript as Transcript; part.status = "complete"; updateMeeting(current); break; }
        if (Date.now() > deadline) throw new Error("Translation is taking longer than expected. Use Resume to check this recording again.");
        await new Promise<void>((resolve, reject) => {
          const onAbort = () => { clearTimeout(timer); reject(new DOMException("Aborted", "AbortError")); };
          const timer = setTimeout(() => { signal.removeEventListener("abort", onAbort); resolve(); }, 6000);
          signal.addEventListener("abort", onAbort, { once: true });
        });
      }
      setProgress(Math.round((i + 1) / current.parts.length * 100));
    }
    await generateSummary(current, signal);
  }

  async function generateSummary(current: Meeting, signal: AbortSignal) {
    setStage(3); setProgress(0);
    const transcript = meetingTranscript(current);
    const material = transcript.segments.length
      ? transcript.segments.map((s) => `[${time(s.start)}${s.speaker ? ` | ${s.speaker}` : ""}] ${s.text}`).join("\n")
      : transcript.text;
    const chunks = splitText(material);
    if (!chunks.length) throw new Error("No transcript is available to summarize.");
    let text = material;
    if (chunks.length > 1) {
      for (let i = current.notes.length; i < chunks.length; i++) {
        setStatus(`Reviewing section ${i + 1} of ${chunks.length}…`);
        const result = await api("/api/summarize", { method: "POST", body: JSON.stringify({ text: chunks[i], title: current.title, mode: "notes" }) }, signal);
        current.notes.push(result.notes); current.cost += result.cost ?? 0; updateMeeting(current); setProgress(Math.round((i + 1) / (chunks.length + 1) * 100));
      }
      text = current.notes.map((notes, i) => `Section ${i + 1}\n${notes}`).join("\n\n");
    }
    setStatus("Consolidating your meeting notes…");
    const result = await api("/api/summarize", { method: "POST", body: JSON.stringify({ text, title: current.title, mode: "final" }) }, signal);
    current.summary = result.summary; current.cost += result.cost ?? 0; updateMeeting(current); setProgress(100); setStatus("Your meeting notes are ready."); setTab("summary");
  }

  async function run(resume = false) {
    if (recordingActive) return;
    setBusy(true); setError(""); setDemo(false);
    const controller = new AbortController(); abort.current = controller;
    try {
      if (resume && meeting?.prepared) {
        const current = structuredClone(meeting);
        if (current.model !== SUMMARY_MODEL) { current.model = SUMMARY_MODEL; current.notes = []; current.summary = undefined; }
        await finishRecording(current, controller.signal);
      } else {
        if (!file || !duration) throw new Error("Choose a recording first.");
        const current: Meeting = { name: file.name, title: title.trim() || "Untitled meeting", duration, model: SUMMARY_MODEL, parts: [], prepared: false, notes: [], cost: 0 };
        updateMeeting(current); setStage(0); setProgress(0);
        const parts = await prepareAudio(file, duration, setStatus, controller.signal);
        setStage(1);
        const total = parts.reduce((sum, p) => sum + p.bytes.length, 0); let uploaded = 0;
        for (let i = 0; i < parts.length; i++) {
          const part = parts[i];
          const { token } = await api("/api/jobs", { method: "POST", body: JSON.stringify({ filename: part.name, size: part.bytes.length, language, diarization }) }, controller.signal);
          for (let start = 0, index = 0; start < part.bytes.length; start += CHUNK_BYTES, index++) {
            setStatus(`Uploading audio part ${i + 1} of ${parts.length}…`);
            const bytes = part.bytes.slice(start, start + CHUNK_BYTES);
            // Replacing the same unstarted audio file is safe to retry.
            let lastError: unknown;
            for (let attempt = 0; attempt < 3; attempt++) {
              try { await api("/api/upload", { method: "PUT", headers: { "Content-Type": "application/octet-stream", "x-job-token": token, "x-chunk-index": String(index) }, body: bytes }, controller.signal); lastError = undefined; break; }
              catch (e) { lastError = e; if (controller.signal.aborted || (e as Error).message.includes("Sign in")) throw e; }
            }
            if (lastError) throw lastError;
            uploaded += bytes.length; setProgress(Math.round(uploaded / total * 100));
          }
          current.parts.push({ token, offset: part.offset, name: part.name, status: "uploaded" }); updateMeeting(current);
          // Release this part's audio after upload.
          part.bytes = new Uint8Array(0);
        }
        current.prepared = true; updateMeeting(current);
        await finishRecording(current, controller.signal);
      }
    } catch (e) {
      setError(controller.signal.aborted ? "Stopped waiting. Jobs already submitted may continue at Sarvam. You can resume after all parts are uploaded; otherwise select the recording and start again." : (e as Error).message);
    } finally { setBusy(false); abort.current = null; }
  }

  function reset() {
    if (recordingActive) return;
    setRecorderVersion((version) => version + 1);
    fileSequence.current++; setMeeting(null); setFile(null); setDuration(null); setTitle(""); setError(""); setStage(-1); setDemo(false); sessionStorage.removeItem(storageKey);
    if (fileInput.current) fileInput.current.value = "";
  }

  const result = demo ? sample : meeting?.summary;
  const transcript = meeting?.parts.some((p) => p.transcript) ? meetingTranscript(meeting) : null;
  const ready = meeting?.prepared && !busy;

  if (auth === "checking") return <div className="loading-screen"><AudioLines size={34} /><p>Opening your workspace…</p></div>;
  if (auth === "no") return <main className="login-screen"><div className="login-brand"><span className="brand-icon"><AudioLines size={23} /></span>minute<span className="brand-period">.</span></div><div className="login-card"><span className="login-lock"><LockKeyhole size={24} /></span><span className="eyebrow">YOUR TEAM’S MEETING SPACE</span><h1>Good conversations.<br /><em>Clear next steps.</em></h1><p>Turn your English and Tamil recordings into notes everyone can act on.</p><form onSubmit={login}><label htmlFor="password">Team password</label><input id="password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Enter your shared password" required disabled={loginBusy} />{error && <div className="error" role="alert">{error}</div>}<button className="primary" disabled={loginBusy}>{loginBusy ? <LoaderCircle className="spin" size={18} /> : <LockKeyhole size={17} />}{loginBusy ? "Signing in…" : "Open workspace"}</button></form><span className="login-foot"><ShieldCheck size={15} /> Protected access for your team</span></div><span className="login-bottom">Less replaying. More moving forward.</span></main>;

  return <div className="app-shell">
    <aside className="sidebar"><a href="/" className="brand" aria-label="Minute home" onClick={(event) => { if (recordingActive) event.preventDefault(); }}><span className="brand-icon"><AudioLines size={23} /></span>minute<span className="brand-period">.</span></a><div className="workspace"><span className="workspace-avatar">T</span><div><strong>Team workspace</strong><small>Shared space</small></div><LockKeyhole size={14} /></div><div className="nav-label">WORKSPACE</div><button className="nav-item active" onClick={() => { setDemo(false); }}><Headphones size={18} /> Meeting studio<span className="nav-marker" /></button><div className="sidebar-note"><span className="note-icon"><Globe2 size={20} /></span><h3>Every voice, understood.</h3><p>English, Tamil, or a little of both. Bring the conversation together in English.</p><span className="language-pill">தமிழ் <span>+</span> English</span></div><div className="sidebar-bottom"><button className="nav-item" onClick={() => setShowHelp(!showHelp)}><CircleHelp size={18} /> How it works</button><button className="nav-item" disabled={recordingActive} onClick={async () => { abort.current?.abort(); try { await api("/api/auth", { method: "DELETE" }); setAuth("no"); setMeeting(null); sessionStorage.removeItem(storageKey); } catch (e) { setError((e as Error).message); } }}><LogOut size={18} /> Sign out</button><div className="team-account"><span className="account-avatar">T</span><div><strong>Your team</strong><small>Password protected</small></div><ShieldCheck size={17} /></div></div></aside>
    <div className="main-shell"><header className="topbar"><div className="breadcrumb">Workspace <span>/</span><strong>Meeting studio</strong></div><span className="secure-label"><ShieldCheck size={15} /> Team access</span></header>
    <main className="main"><div className="page-heading"><div><span className="eyebrow">FROM CONVERSATION TO CLARITY</span><h1>Make every meeting <em>matter.</em></h1><p>Your recording, translated and distilled into what comes next.</p></div><button className="secondary new-meeting" onClick={reset} disabled={busy || recordingActive}><Plus size={17} /> New meeting</button></div>
      {showHelp && <div className="help-panel"><div><h3>One recording. Everything you need.</h3><p>Record from your microphone or upload a file. Your browser extracts mono audio and splits recordings into 15-minute parts. Audio is sent to Sarvam for English transcription/translation; the English text goes to Qwen via OpenRouter for notes. Keep this tab open while uploading. After upload, you can resume processing in this tab. Results stay in this browser session—download them before closing it.</p><p>Maximum 150 minutes and 1 GB. Browser memory may limit large files; export audio first for very large videos. Speakers are anonymous and labels reset between parts. API usage is billed by your providers.</p></div><button className="icon-button" aria-label="Close help" onClick={() => setShowHelp(false)}><X size={18} /></button></div>}
      <div className="studio-grid"><div className="input-column"><section className="card upload-card"><div className="card-heading"><span className="heading-icon"><UploadCloud size={19} /></span><h2>Start with a recording</h2><span className="step-tag">INPUT</span></div><p className="card-intro">Record here or upload a file. We’ll take it from there.</p>
        <AudioRecorder key={recorderVersion} disabled={busy || reading} selectedFile={file} onComplete={(recordedFile, seconds) => void selectFile(recordedFile, seconds)} onActiveChange={setRecordingActive} />
        <div className="input-divider"><span>or upload a file</span></div>
        <input ref={fileInput} id="recording" type="file" accept={EXTENSIONS.map((e) => `.${e}`).join(",")} className="sr-only" disabled={busy || reading || recordingActive} onChange={(e) => void selectFile(e.target.files?.[0])} />
        <button type="button" className={`dropzone ${dragging ? "dragging" : ""} ${file ? "has-file" : ""}`} disabled={busy || reading || recordingActive} onClick={() => fileInput.current?.click()} onDragOver={(e) => { e.preventDefault(); if (!busy && !recordingActive) setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={(e) => { e.preventDefault(); setDragging(false); void selectFile(e.dataTransfer.files[0]); }}><span className="upload-illustration">{reading ? <LoaderCircle size={27} className="spin" /> : file ? <FileAudio2 size={28} /> : <UploadCloud size={28} />}</span><strong>{reading ? "Reading your recording…" : file ? file.name : "Drop your audio or video here"}</strong><span>{file && duration ? `${time(duration)} · ${(file.size / 1024 / 1024).toFixed(1)} MB · Click to replace` : <>or <b>browse files</b> from your device</>}</span><small>MP3, MP4, WAV, M4A & more · Up to 150 min / 1 GB</small></button>
        <div className="field"><label htmlFor="title">Meeting name <span>Optional</span></label><input id="title" placeholder="e.g. Weekly product sync" maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} disabled={busy} /></div>
        <div className="field-row"><div className="field"><label htmlFor="language">Recording language</label><div className="select-wrap"><Globe2 size={16} /><select id="language" value={language} onChange={(e) => setLanguage(e.target.value)} disabled={busy}><option value="unknown">Auto-detect</option><option value="ta-IN">Tamil</option><option value="en-IN">English</option></select><ChevronDown size={15} /></div></div><div className="field"><label>Output language</label><div className="fixed-field"><span className="english-icon">En</span>English<Check size={14} /></div></div></div>
        <div className="field model-field"><label>Summary model <span>via OpenRouter</span></label><div className="fixed-field"><Sparkles size={16} />Qwen3 30B<Check size={14} /></div><small>Open weights · low-cost meeting summaries</small></div>
        <label className="toggle-row"><div><strong>Identify speakers</strong><small>Separate who said what in the transcript</small></div><input type="checkbox" checked={diarization} disabled={busy} onChange={(e) => setDiarization(e.target.checked)} /><span className="toggle" /></label>
        {duration && <p className="estimate"><Clock3 size={14} /> {Math.ceil(duration / 60)} min recording · Sarvam estimate ₹{(duration / 60 * (diarization ? 0.59 : 0.49)).toFixed(2)}<span>+ model usage</span></p>}
        <button className="primary generate" disabled={busy || recordingActive || !file || !duration || reading} onClick={() => void run()}>{busy ? <LoaderCircle className="spin" size={18} /> : <Sparkles size={18} />}{busy ? "Working on your meeting…" : "Create meeting notes"}</button><div className="upload-foot"><LockKeyhole size={13} /> API keys stay on the server</div>
      </section><div className="mini-card"><span className="mini-icon"><AudioLines size={20} /></span><div><strong>A little less replay. A lot more clarity.</strong><p>Summary, decisions, action items, and a full English transcript.</p></div></div></div>
      <section className="card result-card"><div className="result-header"><div className="result-label"><span className="heading-icon"><FileText size={19} /></span><h2>Your meeting, made clear</h2></div>{result && <button className="icon-button" title="Download notes" aria-label="Download notes" onClick={() => exportFile("meeting-notes.md", summaryMarkdown(result), "text/markdown")}><Download size={18} /></button>}</div>
        <div className="tabs" role="tablist" aria-label="Meeting output"><button role="tab" aria-selected={tab === "summary"} className={tab === "summary" ? "selected" : ""} onClick={() => setTab("summary")}><Sparkles size={15} /> Summary</button><button role="tab" aria-selected={tab === "transcript"} className={tab === "transcript" ? "selected" : ""} onClick={() => setTab("transcript")}><AudioLines size={16} /> English transcript</button>{demo && <span className="sample-badge">SAMPLE</span>}</div>
        {busy && <div className="processing" aria-live="polite"><div className="processing-top"><span className="processing-icon"><AudioLines size={24} /></span><div><strong>{status}</strong><span>This can take a few minutes. Keep this tab open.</span></div><button className="text-button" onClick={() => abort.current?.abort()}>Stop</button></div><div className="stage-list">{stages.map((s, i) => <div key={s} className={`${i === stage ? "current" : ""} ${i < stage ? "done" : ""}`}><span>{i < stage ? <Check size={12} /> : i === stage ? <LoaderCircle size={12} className="spin" /> : <span className="stage-dot" />}</span>{s}</div>)}</div><div className="progress-track"><div style={{ width: `${progress || 3}%` }} /></div></div>}
        {error && <div className="error result-error" role="alert">{error}{ready && <button className="text-button" disabled={recordingActive} onClick={() => void run(true)}>{transcript ? "Retry / resume" : "Resume processing"}</button>}</div>}
        {!result && !busy && !transcript && <div className="empty-result"><div className="empty-art"><span className="empty-art-back" /><div className="paper"><span className="paper-icon"><AudioLines size={23} /></span><i /><i /><i /><div><span /><span /></div></div><span className="sparkle-one"><Sparkles size={23} /></span><span className="sparkle-two"><Check size={18} /></span></div><span className="eyebrow">THE GOOD PARTS, ALL IN ONE PLACE</span><h2>Big conversations.<br />Beautifully clear notes.</h2><p>Record or upload a meeting to find the key ideas,<br className="desktop-break" /> decisions, and next steps—without the replay.</p><button className="sample-button" onClick={() => { setDemo(true); setTab("summary"); }}><Play size={14} fill="currentColor" /> See an example</button><div className="empty-features"><span><FileText size={15} /> Clear summary</span><span><ListChecks size={15} /> Action items</span><span><Globe2 size={15} /> English transcript</span></div></div>}
        {tab === "summary" && result && <><div className="meeting-title"><div className="meeting-meta"><span>{demo ? "EXAMPLE MEETING" : "MEETING NOTES"}</span><span><Clock3 size={13} /> {demo ? "32 min" : `${Math.ceil((meeting?.duration ?? 0) / 60)} min`}</span></div><h2>{result.title}</h2>{demo && <p className="sample-notice">Illustrative sample · no recording has been processed</p>}</div><Summary value={result} /></>}
        {tab === "summary" && transcript && !result && !busy && <div className="transcript-ready"><Check size={26} /><h3>Your English transcript is ready.</h3><p>Resume to create the consolidated notes.</p><button className="primary" disabled={recordingActive} onClick={() => void run(true)}><Sparkles size={16} /> Create summary</button></div>}
        {tab === "transcript" && (demo ? <div className="transcript-ready"><p>The example shows a summary only. Upload a recording to see its full English transcript.</p></div> : transcript ? <div className="transcript-view"><div className="transcript-top"><span>Translated to English · Source: {transcript.language}</span><button className="text-button" onClick={() => exportFile("english-transcript.txt", transcript.segments.length ? transcript.segments.map((s) => `[${time(s.start)}] ${s.speaker ?? ""}\n${s.text}`).join("\n\n") : transcript.text)}><Download size={14} /> Download</button></div>{transcript.segments.length ? transcript.segments.map((s, i) => <div className="transcript-segment" key={i}><time>{time(s.start)}</time><div>{s.speaker && <strong>{s.speaker}</strong>}<p>{s.text}</p></div></div>) : <p className="transcript-plain">{transcript.text}</p>}</div> : null)}
        {ready && !result && !busy && !error && !transcript && <div className="resume-bar"><p>Your uploaded recording is ready to resume.</p><button className="primary" disabled={recordingActive} onClick={() => void run(true)}>Resume processing</button></div>}
        {result && <div className="result-footer"><span><ShieldCheck size={14} /> {demo ? "Sample output" : "Saved in this browser session"}</span>{!demo && <button className="text-button" disabled={busy || recordingActive} onClick={() => void run(true)}><Sparkles size={14} /> Regenerate</button>}<button className="text-button" onClick={() => exportFile("meeting-notes.json", JSON.stringify({ summary: result, transcript: demo ? null : transcript, model: meeting?.model }, null, 2), "application/json")}><Download size={14} /> Export JSON</button></div>}
      </section></div>
      <footer className="page-footer"><span>Made for the moments after the meeting.</span><span>Speech by Sarvam <span className="footer-plus">+</span> Intelligence via OpenRouter</span></footer>
    </main></div>
  </div>;
}
