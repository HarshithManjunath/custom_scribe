# Verification — December 3, 2026

## Automated

- TypeScript strict type check passed.
- Next.js 16.5.0 production build passed on Node 24.19.0.
- All seven core tests passed, covering same-origin checks behind a local reverse proxy, encrypted capability integrity/purpose/expiry, supported transcript formats, cross-part timestamp offsets and distinct speaker labels, complete transcript chunking, provider URL restrictions, and structured summary validation.
- Dependency installation audit reported zero vulnerabilities for the installed dependency set.

## Live browser smoke test

Used an approximately 18-second synthetic English meeting generated locally with Windows Speech Synthesis. No real meeting recording was used. The supplied provider credentials were passed to the local production preview through hidden stdin and kept in process memory; they were not written into the application or environment files.

Verified in the in-app browser:

1. Team password sign-in worked using an HTTP-only session cookie.
2. Selected a WAV file through the file picker; duration and file size appeared.
3. Locally served FFmpeg module worker/WASM loaded and converted the audio to a compressed MP3 part.
4. The app created and uploaded a real Sarvam Saaras v4 translation batch job using the account's S3 presigned storage endpoint, started it, polled status, downloaded its result, and rendered the English transcript with a speaker label.
5. OpenRouter's `qwen/qwen3-30b-a3b-instruct-2507` returned a schema-valid summary containing the invite-only beta decision, Priya's prototype action due Friday, Arjun's feedback action due before the next meeting, and the unresolved launch date.
6. Switched between Summary and English transcript tabs.
7. Downloaded the JSON summary/transcript bundle.
8. Refreshed the browser; the summary and both action items were restored from sessionStorage.
9. Inspected the narrow, stacked layout and read browser error/warning logs during processing; none were reported in that check.

The initial upload integration revealed an S3 backend absent from the reference's storage enum. The final implementation uses compressed files below Vercel's default body limit and supports S3/Azure/Google presigned upload hosts, instead of assuming Azure block uploads.

## Limits of this verification

- No real Tamil recording was provided, so Tamil translation quality has not been assessed.
- A full 150-minute/1 GB recording has not been run through the browser. Duration/size controls, 15-minute splitting, ordering, offsets, and transcript chunking are implemented; long-recording memory use and provider processing time need a representative acceptance test.
- The live smoke test used Qwen, which is the only supported summary model.
- The app was built for Vercel and tested with `next start` locally. No Vercel account deployment was performed.
- Session recovery after a completed summary was verified. Deliberately interrupting a paid job at every processing stage was not tested.

Deployment configuration and operation details are in `README.md`.

## Direct microphone recording enhancement

- All 16 tests passed, including nine new recorder tests for start/pause/resume/stop, paused duration exclusion, preserving the final audio chunk, stop while paused, the 150-minute limit, permission denial, microphone disconnection, cleanup during pending permission and active capture, very short recordings, and MP4/M4A format selection.
- Strict TypeScript checking and the production build passed.
- Browser verification used the actual recorder component and browser MediaRecorder with a synthetic Web Audio stream supplied by a temporary local harness. The harness was removed after verification; it is not part of the deployed app. No real microphone permission was requested, no ambient audio was captured, and no paid API calls were made for this enhancement check.
- Verified Start, Pause, Resume, and Stop controls; the elapsed clock remained unchanged across paused observations, then advanced after resuming.
- Stopping produced a WebM file, an audio preview/download control, a populated file selection and duration, and an enabled Create meeting notes button. Upload/reset/sign-out actions were disabled during capture.
- Clicking Create meeting notes successfully converted the captured WebM with FFmpeg and reached the existing Sarvam job endpoint. The isolated test server intentionally had no Sarvam key, so processing stopped at the expected missing-key response before any provider request.
- Real hardware microphone permission behavior and long microphone recordings remain acceptance checks for the target devices. HTTPS or localhost is required; the permissions header now allows microphone access from the app's own origin.
