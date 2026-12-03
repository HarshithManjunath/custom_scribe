# Minute

A Vercel-ready meeting notes app for English and Tamil audio/video recordings, up to **150 minutes**. Sarvam Saaras v4 translates speech into English; OpenRouter creates a consolidated summary, key points, decisions, action items, and open questions.

## Record directly

Use **Start recording** to capture microphone audio in the app, **Pause recording** / **Resume recording** to omit breaks, and **Stop recording** to finish. The elapsed timer excludes pauses. After stopping, preview or download the recording, then choose **Create meeting notes** to run the same Sarvam and Qwen pipeline as an uploaded file. You can still upload existing audio and video files.

Microphone recording requires browser permission and HTTPS (localhost works for development). The app enables microphone access only for its own origin using `Permissions-Policy: microphone=(self)`. It records microphone audio, including sound the microphone can hear; it does not directly capture system/tab audio or video. The browser chooses a supported WebM/Opus, MP4, or Ogg format. Captured duration comes from the recording timer because browser-generated WebM files can omit finite duration metadata.

The recorder automatically stops at 150 minutes. Keep the tab open and the device awake while recording. Audio is held in browser memory until processing, and is not saved in sessionStorage: download the recording to keep a copy before navigating away or closing the tab. The microphone is released on stop, failure, or leaving the page. A disconnected microphone saves the captured portion when the browser supplies it.

## Run locally

Requires Node.js 22.13+ (Node 24 LTS recommended).

```powershell
npm install
Copy-Item .env.example .env.local
```

Fill in `.env.local`:

| Variable | Purpose |
| --- | --- |
| `SARVAM_API_KEY` | Sarvam Model APIs key |
| `OPENROUTER_API_KEY` | OpenRouter key with available credits |
| `APP_PASSWORD` | A long password shared with your team |
| `SESSION_SECRET` | Random string, at least 32 characters |

Generate a session secret:

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
npm run dev
```

Open http://localhost:3000 and enter the team password. The app deliberately requires authentication in development as well as production. Provider secrets never use a `NEXT_PUBLIC_` prefix and never enter the client bundle. No supplied API keys are saved in source files.

## Deploy to Vercel

1. Push this folder to a private Git repository and import it into Vercel, or run `npx vercel` from the folder.
2. Select the **Next.js** framework, use Node.js **24.x**, build command `npm run build`, install command `npm ci`, and leave the output directory at its framework default.
3. Add `SARVAM_API_KEY`, `OPENROUTER_API_KEY`, `APP_PASSWORD`, and `SESSION_SECRET` in the Vercel project's environment variables. Set them separately for Production and any Preview environment you use.
4. Deploy. Visit the HTTPS URL and sign in with the shared password.
5. Set a Vercel Firewall rate limit on `/api/auth` for repeated login attempts and a usage limit on your provider keys. The app includes a failed-login delay, but a shared password is not a full identity system.

No database, Blob store, cron, or background worker is required. The postinstall script copies FFmpeg's browser modules and WASM into `public/ffmpeg`; these are served as static assets. All API functions use Node.js with a 60-second maximum. Confirm your selected Vercel plan's current duration allowance. Large recordings are never sent as one Vercel request: the browser converts them into **15-minute, 32 kbps mono MP3 parts** of about 3.6 MB each, below Vercel's default 4.5 MB limit. Each part is proxied through an authenticated function to Sarvam's presigned storage. S3, Azure, and Google provider storage URLs are supported; no browser storage CORS configuration is needed.

## Processing and recovery

1. Select audio or video. The browser reads duration and uses locally served FFmpeg WebAssembly to extract 16 kHz mono MP3 audio at 32 kbps. Inputs are limited to **1 GB / 150 minutes**. Use a recent desktop Chrome or Edge browser; browser memory and media codec support can impose lower practical limits. Export audio before upload if a video is too large. FFmpeg assets require the COOP/COEP headers in `next.config.ts`; do not remove them.
2. Audio is split at 15-minute boundaries: a 150-minute recording becomes ten Sarvam jobs. Files below 15 minutes remain one job. Each prepared file is capped at 4,000,000 bytes, below Vercel's default request body limit. The server validates sizes, encrypts upload capabilities, and only connects to supported provider storage hosts. Short parts and compressed uploads trade a little acoustic context for reliable serverless hosting.
3. Sarvam runs asynchronously with `saaras:v4`, `mode: translate`, optional diarization, and automatic recording-language detection (`language_code: unknown`). Language detection is fixed on the server for uploads and microphone recordings; there is no manual language selector. All uploaded jobs are started before polling. Polls are at least six seconds apart. Fifteen-minute job boundaries may split an utterance; review the transcript near boundaries for critical details.
4. The app preserves part order and shifts timestamps back to the full recording timeline. Speaker labels are **scoped to each part**; there is no automatic identity matching across parts. The transcript is English; the app does not request an additional original-language transcript.
5. Long transcripts are split into roughly 32,000-character sections. Each section gets factual notes in a separate OpenRouter request, followed by a final structured consolidation. Short transcripts use one summary request. The prompt forbids invented owners/deadlines and distinguishes proposals from decisions. Treat generated notes as a draft to review.
6. The current meeting, encrypted job capabilities, completed transcripts, and intermediate notes live in **sessionStorage** for this browser tab. Keep the tab open during audio preparation and upload. After all parts are uploaded, refresh and use **Resume processing** or **Retry / resume** if interrupted. Incomplete uploads require starting again. Signing out or starting a new meeting clears the saved session. Storage limits/privacy settings can prevent session persistence; download results before closing the tab.
7. Regenerating uses Qwen to summarize the existing English transcript. It does not retranscribe. Retrying an OpenRouter call can incur another charge if the provider completed an earlier request whose response was lost. Stop cancels client work; already submitted provider jobs may continue and be billed. Job capabilities expire after 24 hours; login sessions expire after eight hours.

Results can be downloaded as Markdown notes, a plain English transcript, or a JSON bundle. There is no server-side meeting history or deletion API in this version. Recordings and text are processed by Sarvam and the OpenRouter-selected provider under their retention policies. The OpenRouter request excludes providers that declare data collection (`data_collection: deny`); this is not a zero-retention guarantee. The app does not create separate persistent cloud storage.

## Models and estimated cost

Prices checked December 3, 2026; provider routing, availability, and prices may change.

| Model | OpenRouter ID | Input / 1M tokens | Output / 1M tokens |
| --- | --- | ---: | ---: |
| **Qwen3 30B A3B Instruct 2507** (default, open weights) | `qwen/qwen3-30b-a3b-instruct-2507` | $0.04815 | $0.1931 |

All summaries use Qwen3 30B A3B Instruct through OpenRouter. The model is fixed on the server and cannot be overridden by client requests or environment variables. Review a few real Tamil/English meetings for omitted actions and incorrect decisions. At 20,000 input + 2,000 output tokens, one Qwen summary is about **$0.00135**. Long recordings require extra intermediate requests.

Sarvam pay-as-you-go STT currently lists **₹0.49/min** or **₹0.59/min with diarization**. A 150-minute meeting is approximately **₹73.50 / ₹88.50**, respectively, before taxes or any account-specific pricing. Sarvam will usually dominate processing cost; Vercel bandwidth/compute charges are additional. The app's estimate uses these published rates and is not an invoice.

Sources: [Sarvam batch API](https://docs.sarvam.ai/api/api-guides-tutorials/speech-to-text/batch-api), [Sarvam pricing](https://docs.sarvam.ai/api/getting-started/pricing), [Qwen pricing](https://openrouter.ai/qwen/qwen3-30b-a3b-instruct-2507/pricing), [Vercel function limits](https://vercel.com/docs/functions/limitations).

## Verify

```powershell
npm run typecheck
npm test
npm run build
```

Automated tests cover capability integrity/expiry, provider URL constraints, transcript response formats, ordered timestamp consolidation, transcript chunking, and structured output validation. Live provider and browser checks are documented in `VERIFICATION.md` when performed; no mock provider response is represented as a real recording result.
