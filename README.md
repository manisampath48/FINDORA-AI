# FINDORA AI — Explainable Lost & Found Recovery Platform

FINDORA AI is a full-stack lost-and-found recovery platform powered by Google Sign-In, Firebase Firestore, and server-side Gemini multimodal reasoning. It turns unstructured lost and found reports (with or without photographs) into explainable candidate matches, conducts blind ownership verification without leaking private clues, and coordinates auditable physical handovers through Recovery Hubs and one-time cryptographic handover codes.

---

## Problem Statement & Solution

Traditional lost-and-found boards suffer from three recurring failures:

1. **Inconsistent descriptions & missing photos**: Owners describe a _"navy leather rucksack"_ while finders log a _"dark blue backpack"_, and many lost reports have no photo at all.
2. **Public detail leakage**: Posting distinguishing details publicly enables opportunistic impersonators to claim items they do not own.
3. **Unsafe, unverified handovers**: Meeting strangers without structured ownership proof or chain-of-custody logs exposes both parties to fraud and safety risks.

**FINDORA AI solves these end to end:**

- **Multimodal & Text-Only Attribute Extraction**: Server-side Gemini extracts normalized traits (category, canonicalized colors, brand, shape, materials, distinguishing marks, keywords) from optional compressed images and/or text.
- **Explainable Weighted Matching**: Every candidate match displays grounded **Supporting**, **Conflicting**, and **Missing** evidence alongside its exact score breakdown — never an opaque black-box percentage.
- **Blind, Leak-Checked Ownership Verification**: Hidden details and exact addresses are stored in a private Firestore subcollection (`items/{itemId}/private/details`). Server-side Gemini generates 3 open-ended verification questions that are automatically scanned by a leak guard and regenerated if they reveal any private clue or use leading yes/no phrasing. Claimants have a strict 3-attempt lockout, and **only the original reporter** can approve or reject ownership.
- **Auditable Recovery Hub & One-Time Handover Codes**: Approved claims assign the nearest Recovery Hub, log custody milestones (`scheduled -> received_at_hub -> released_by_hub -> recovered`), and support short-lived HMAC-verified one-time handover codes (with QR payloads) where owners cannot self-verify.

---

## Architecture Overview

```text
┌───────────────────────────────────────────────────────────────────────────┐
│  React 19 + TypeScript + Vite SPA (Tailwind CSS v4, WCAG 2.1 AA)          │
│  ├─ AuthContext (Firebase Google Sign-In, verified email required)        │
│  ├─ Client Media Pipeline (JPEG/PNG/WEBP, <=5MB input -> <=800px WebP/JPG │
│  │  <=500KB base64 stored in Firestore items/{id}/media/{mediaId})        │
│  ├─ Deterministic Matching + Evidence Builder (src/lib/matching.ts)       │
│  ├─ Firestore Data Layer (src/lib/dataService.ts) with transactional      │
│  │  deduplicated notifications & isolated private details subcollection   │
│  └─ Optional Google Maps / Places + FCM Web Push (graceful fallbacks)     │
└────────────────────────────────────┬──────────────────────────────────────┘
                                     │ HTTPS + Firebase ID Token (Bearer)
┌────────────────────────────────────▼──────────────────────────────────────┐
│  Express Server (server.ts / server/routes.ts)                            │
│  ├─ Security Headers (CSP, HSTS, X-Content-Type-Options, COOP, Referrer)  │
│  ├─ Firebase ID Token Verification via Google JWKS (jose)                 │
│  ├─ Strict Zod Input Validation (.strict()) + Per-User Rate Limiter       │
│  ├─ Prompt-Injection Isolation (<untrusted_user_input> + leakGuard.ts)    │
│  ├─ Server-Side Gemini SDK (@google/genai) — GEMINI_API_KEY server-only   │
│  └─ HMAC-SHA256 One-Time Handover Code Service (server/handoverService.ts)│
└────────────────────────────────────┬──────────────────────────────────────┘
                                     │
┌────────────────────────────────────▼──────────────────────────────────────┐
│  Firebase Platform                                                        │
│  ├─ Firebase Auth (Google OAuth provider)                                 │
│  └─ Cloud Firestore (firestore.rules: owner-only writes, private clue     │
│     isolation, two-party claim visibility, immutable client user roles)   │
└───────────────────────────────────────────────────────────────────────────┘
```

### Tech Stack

- **Frontend**: React 19, TypeScript 5.8 / 7, Vite 8, Tailwind CSS 4, Lucide Icons, Zod 4, `@vis.gl/react-google-maps`, `qrcode`
- **Backend**: Node.js + Express 4, `tsx`, `@google/genai`, `jose` (JWKS Firebase ID token verification), `zod`
- **Database & Auth**: Firebase Authentication (Google Sign-In) + Cloud Firestore (Firestore-only compressed media storage — zero Firebase Storage dependency)
- **Testing & Quality**: Vitest 5, React Testing Library, `jsdom`, `axe-core`, `@vitest/coverage-v8`, ESLint + `@firebase/eslint-plugin-security-rules`

---

## AI Workflow & Matching Methodology

### 1. Server-Side Gemini Endpoints (`/api/ai/*`)

All Gemini calls execute exclusively on the Express backend after verifying the caller's Firebase ID token and applying per-user sliding-window rate limits (30 req/min on `/api/ai/*`, 20 req/min on `/api/handover/*`):

| Endpoint                              | Purpose                                                                                                                                                                                                                                   |
| :------------------------------------ | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /api/ai/extract-attributes`     | Extracts structured traits (`category`, `colors`, `brand`, `shape`, `materials`, `marks`, `keywords`, `summary`, `detectedLanguage`) from text and optional compressed base64 image. Includes 15-minute server-side content hash caching. |
| `POST /api/ai/score-match`            | Computes semantic reasoning score (`0–100`) and concise explanation comparing a lost item and a candidate found item.                                                                                                                     |
| `POST /api/ai/investigate`            | Runs the Investigation Agent to list matching/conflicting traits and recommend `auto_verify`, `human_review`, or `reject` (advisory only).                                                                                                |
| `POST /api/ai/verification-questions` | Generates 3 open-ended ownership verification questions grounded in private clues and runs automated leak detection (`server/leakGuard.ts`) with retry and safe fallback if any secret token or yes/no pattern leaks.                     |
| `POST /api/ai/evaluate-answers`       | Summarizes claimant answers for the human reviewer, flags prompt-injection attempts, and never approves claims automatically.                                                                                                             |

### 2. Deterministic Matching Score & Evidence Builder (`src/lib/matching.ts`)

Candidates are filtered to the opposite report type (`lost` vs `found`), compatible category, within **25 km** (`DEFAULT_RADIUS_KM`), within **30 days** (`DEFAULT_TIME_WINDOW_DAYS`), and capped at the top **20** candidates (`CANDIDATE_LIMIT`).

The composite score (`0–100`) combines four weighted components (`DEFAULT_MATCH_WEIGHTS`):

$$\text{Score} = 0.40 \times \text{Similarity} + 0.30 \times \text{Reasoning} + 0.15 \times \text{Distance} + 0.15 \times \text{Time}$$

- **Attribute Similarity (40%)**: Weighted comparison across normalized category, canonicalized colors (e.g., _charcoal/jet -> black_, _midnight -> navy_), brand, shape, materials, distinguishing marks, and token cosine similarity.
- **Gemini Semantic Reasoning (30%)**: Server-side reasoning score (with graceful deterministic fallback if Gemini is temporarily unavailable).
- **Distance Decay (15%)**: Haversine distance (`haversineKm`) with exponential decay relative to `DEFAULT_RADIUS_KM`.
- **Time Proximity (15%)**: Temporal decay across `DEFAULT_TIME_WINDOW_DAYS`, with chronological consistency checks (a found report occurring far before a lost timestamp lowers confidence and surfaces a conflict).
- **Score Threshold**: Matches scoring `< 35` (`MATCH_SCORE_THRESHOLD`) are suppressed to prevent noise.
- **Duplicate Prevention**: Match IDs are deterministically keyed (`match_{lostId}_{foundId}`) so repeated scans update rather than duplicate records.
- **Structured Evidence**: Every persisted match builds explicit `supporting`, `conflicting`, and `missing` evidence lists so users always see _why_ two items matched and what remains unverified.

---

## Media Storage Architecture (Firestore-Only)

FINDORA AI uses **Firestore-only compressed image storage** and does not require Firebase Storage:

1. Client validates uploaded files against an explicit allowlist (`image/jpeg`, `image/png`, `image/webp`) and a **5 MB** raw size limit (`src/lib/imageCompression.ts`).
2. Images are resized client-side to at most **800 px** on the longest side and iteratively compressed (WebP/JPEG) to stay safely under the **500 KB** encoded document budget (never exceeding Firestore's 1 MiB document cap).
3. Compressed media documents are stored at `items/{itemId}/media/{mediaId}` with owner-only write enforcement in `firestore.rules`.

---

## Security & Privacy Architecture

- **Zero Client Secrets**: `GEMINI_API_KEY`, `HANDOVER_CODE_SECRET`, and `@google/genai` exist strictly on the server. Production source maps are disabled (`build.sourcemap: false`), and server logs pass through `redactSecrets()` before output.
- **Authenticated API & Rate Limiting**: Every `/api/ai/*` and `/api/handover/*` route validates a Firebase ID token (`jose` JWKS verification requiring `email_verified === true`), validates request payloads with `.strict()` Zod schemas, and enforces bounded per-user rate limiting with `Retry-After` headers. Unknown `/api/*` paths return JSON `404`.
- **Prompt-Injection Defense**: All 5 Gemini prompt builders strip angle-bracket breakout sequences and control characters, isolate untrusted user text inside `<untrusted_user_input>` / `<untrusted_claimant_answer>` delimiters, and prepend an explicit `UNTRUSTED_DATA_POLICY` system instruction.
- **Firestore Security Rules (`firestore.rules`)**:
  - `users/{userId}`: Self-service profile edits restricted to `['name', 'photoURL', 'fcmToken', 'updatedAt']`; `role` is immutable from the client (`incoming().role == existing().role`).
  - `items/{itemId}/private/details`: Owner-only reads/writes (`allow list: if false`) so exact addresses and hidden clues are never exposed publicly.
  - `items/{itemId}/media/{mediaId}`: Owner-only creates/deletes with MIME (`image/jpeg`, `image/png`, `image/webp`) and encoded size (`<= 500000` chars) validation.
  - `claims/{claimId}`: Readable and listable **only** by the two involved parties (`claimantId` and `finderId`); claimants cannot escalate `status` to `approved`, and `attemptsUsed` is bounded (`<= 3`).
  - `notifications/{notificationId}`: Transactional deterministic dedupe (`notif_{userId}_{eventKey}`) prevents duplicate alerts for the same event.
- **Security Headers & CSP**: Configured in both `server.ts` and `firebase.json` (`Content-Security-Policy`, `Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, `Cross-Origin-Opener-Policy: same-origin-allow-popups`).

---

## Accessibility (WCAG 2.1 AA)

- Semantic landmarks (`header`, `nav`, `main`, `footer`), single `<h1>` per page, logical heading order, and keyboard-accessible **Skip to main content** link.
- Explicit `<label htmlFor>` associations on every form input, validation errors wired via `aria-invalid` + `aria-describedby`, and `aria-live` status announcements for toasts and async states.
- Full keyboard navigation, visible focus rings, modal focus trapping and focus restoration (`GlobalSearchModal`), and `prefers-reduced-motion` support.
- Contrast `>= 4.5:1` across surfaces (dark navy text `#172033` on teal `#19BCAF` and amber warning badges — never white text on teal/warning).
- Automated WCAG 2.1 AA verification via `axe-core` in `tests/accessibility.test.tsx`.

---

## Environment Variables

Copy `.env.example` to `.env` (`.env*` is gitignored; never commit real secrets):

| Variable                   | Classification           | Required          | Description & Fallback                                                                                                   |
| :------------------------- | :----------------------- | :---------------- | :----------------------------------------------------------------------------------------------------------------------- |
| `GEMINI_API_KEY`           | **[SECRET]** Server-only | Yes (for live AI) | Gemini API key used strictly by `server/gemini.ts`. Never prefix with `VITE_`.                                           |
| `HANDOVER_CODE_SECRET`     | **[SECRET]** Server-only | Optional          | HMAC signing key for one-time handover codes. Falls back to an ephemeral 256-bit random key per server startup if unset. |
| `APP_URL`                  | **[RUNTIME]** Non-secret | Optional          | Hosted base URL (provided by runtime environment).                                                                       |
| `PORT`                     | **[RUNTIME]** Non-secret | Optional          | Express server listen port (defaults to `3000`).                                                                         |
| `VITE_GOOGLE_MAPS_API_KEY` | **[PUBLIC]** Client-safe | Optional          | HTTP-referrer-restricted Google Maps JS & Places key. Falls back to manual location entry and list view if unset.        |
| `VITE_GOOGLE_MAPS_MAP_ID`  | **[PUBLIC]** Client-safe | Optional          | Cloud Map ID for Advanced Markers. Falls back gracefully if unset.                                                       |
| `VITE_FIREBASE_VAPID_KEY`  | **[PUBLIC]** Client-safe | Optional          | FCM Web Push public VAPID key. In-app Firestore notifications continue working if unset.                                 |

Firebase Web App public configuration (`projectId`, `apiKey`, `authDomain`, `firestoreDatabaseId`) is loaded from `firebase-applet-config.json`.

---

## Local Setup & Commands

### Prerequisites

- Node.js 20+ (or Bun) and npm
- A Firebase project with **Google Sign-In** enabled in Firebase Auth and a **Cloud Firestore** database
- A server-side `GEMINI_API_KEY`

### Installation & Development

```bash
# 1. Install dependencies
npm install

# 2. Configure local environment variables
cp .env.example .env
# Edit .env and set GEMINI_API_KEY

# 3. Start full-stack dev server (Express API + Vite middleware on http://localhost:3000)
npm run dev
```

### Verification, Testing & Build Scripts

```bash
# TypeScript typecheck & lint
npm run lint
npm run typecheck

# Validate Firestore Security Rules syntax & best practices
npm run lint:rules

# Run automated test suite (Vitest + React Testing Library + axe-core)
npm test

# Run test suite with V8 coverage report
npm run test:coverage

# Build production client bundle (dist/)
npm run build

# Run production server (serves dist/ + /api/* on PORT, default 3000)
npm start
```

### Deploying Firestore Rules & Indexes

```bash
firebase deploy --only firestore:rules,firestore:indexes
```

---

## Deployment

### Primary Architecture — Full-Stack Node.js / Cloud Run (Recommended)

FINDORA AI runs as a unified Express + Vite SPA server (`server.ts`) that serves `/api/*` endpoints (with JSON `404` fallback for unknown `/api/*` paths) before serving the compiled static client bundle from `dist/`.

1. **Build the production client bundle**:
   ```bash
   npm run build
   ```
   Runs `NODE_ENV=production vite build` to compile `dist/` with React production JSX, zero source maps (`build.sourcemap: false`), zero dev file paths, and fingerprinted image assets under `dist/assets/`.
2. **Configure server-side secrets & runtime env vars** in Cloud Run / your Node.js 22 host (never in client code or `.env` committed to Git):
   - `NODE_ENV=production`
   - `GEMINI_API_KEY` (**required** server-side secret)
   - `HANDOVER_CODE_SECRET` (**required for production restarts** — persistent 32+ byte secret, e.g. `openssl rand -hex 32`)
   - `PORT=3000` (or platform-assigned `PORT`)
3. **Configure single-instance Cloud Run scaling while handover OTPs remain process-local**:
   Because `HandoverCodeService` and `UserRateLimiter` store active state in Node.js process memory, deploy Cloud Run explicitly pinned to a single active instance (`--max-instances=1`):
   ```bash
   gcloud run deploy findora-ai \
     --source . \
     --region <your-region> \
     --min-instances=0 \
     --max-instances=1 \
     --set-env-vars="NODE_ENV=production" \
     --set-secrets="GEMINI_API_KEY=gemini-api-key:latest,HANDOVER_CODE_SECRET=handover-code-secret:latest"
   ```
   _(Moving to multi-instance autoscaling requires migrating OTP and rate-limit state to a shared store such as Redis or Firestore TTL records.)_
4. **Start the production server** (executed automatically by Cloud Run / Node 22 hosts):
   ```bash
   npm start
   ```
   (`node server.ts` on Node.js 22+, serving `/api/*` and `dist/` with CSP, HSTS, COOP, and security headers over HTTPS.)
5. **Deploy Firestore rules & indexes only** via Firebase CLI:
   ```bash
   firebase deploy --only firestore:rules,firestore:indexes
   ```
   _(Do **not** deploy static-only `firebase deploy --only hosting` without a Cloud Run rewrite, because the `/api/*` backend runs on Node/Cloud Run.)_

### Optional — Fronting Cloud Run with Firebase Hosting

If you later choose to place Firebase Hosting in front of your deployed Cloud Run service, add a `/api/**` Cloud Run rewrite **before** the SPA fallback in `firebase.json` (using your actual deployed Cloud Run `serviceId` and `region`):

```json
"rewrites": [
  { "source": "/api/**", "run": { "serviceId": "<your-cloud-run-service-id>", "region": "<your-region>" } },
  { "source": "**", "destination": "/index.html" }
]
```

### Firebase OAuth Authorized Domains & API Key Restrictions

- **Local Development (`localhost`)**: In Firebase Console -> **Authentication -> Settings -> Authorized domains**, click **Add domain**, add `localhost`, and add any custom production domain you deploy to.
- **Browser Key Restrictions**: In Google Cloud Console -> **APIs & Services -> Credentials**, restrict your public Firebase Web API key and optional `VITE_GOOGLE_MAPS_API_KEY` by **HTTP referrer** (your production domain(s) and `http://localhost:3000/*`) and API allowlist.

---

## Known Limitations

- **In-Memory Rate Limiter & Handover Code Store**: `UserRateLimiter` and `HandoverCodeService` store active buckets/tokens in Node.js process memory. For horizontally scaled multi-instance deployments, back these with a shared store (e.g., Redis or Firestore TTL collection) and configure a shared `HANDOVER_CODE_SECRET`.
- **Optional External Services**: Google Maps interactive pin picking (`VITE_GOOGLE_MAPS_API_KEY` / `VITE_GOOGLE_MAPS_MAP_ID`) and Web Push (`VITE_FIREBASE_VAPID_KEY`) are optional; when omitted, the app automatically degrades to manual area/coordinate entry, nearby list views, and in-app Firestore notifications.
- **Role Assignment**: User roles (`user` vs `hubStaff`) cannot be escalated from client requests and must be provisioned server-side or via Firebase Admin / Console.
