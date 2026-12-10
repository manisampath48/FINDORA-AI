# FINDORA AI — System Architecture

FINDORA AI is a full-stack lost-and-found recovery platform built with React 19, TypeScript, Vite, Tailwind CSS, Express (Node 22 native TypeScript execution), Firebase Authentication + Cloud Firestore, and server-side Google Gemini AI.

## 1. Repository Layout

```text
├── server.ts                        # Express bootstrap, CSP/security headers, Vite dev / static prod serving
├── server/
│   ├── authMiddleware.ts            # Firebase ID token verification via Google JWKS (jose)
│   ├── apiSchemas.ts                # Strict Zod request schemas, secret redaction, per-user rate limiter
│   ├── routes.ts                    # Authenticated /api/ai/* and /api/handover/* HTTP endpoints
│   ├── geminiCore.ts                # Gemini client init, LRU cache, retry/backoff, prompt-injection delimiters
│   ├── gemini.ts                    # Attribute extraction, match reasoning, leak-checked questions, investigation
│   ├── handoverService.ts           # Cryptographic 6-char one-time handover codes, HMAC proofs, lockout
│   └── leakGuard.ts                 # Verification question private-clue leak detection & safe fallbacks
├── src/
│   ├── config/
│   │   └── appConfig.ts             # Centralized domain limits, weights, TTLs, and user-safe error messages
│   ├── lib/
│   │   ├── errors.ts                # Unified AppError hierarchy, safe error mapping, structured logging
│   │   ├── apiClient.ts             # Authenticated fetch client (Firebase ID token + ApiClientError)
│   │   ├── firebase.ts              # Firebase Auth (Google OAuth) & Firestore initialization
│   │   ├── firestoreErrors.ts       # Structured Firestore permission/operation error handler
│   │   ├── matchingPrimitives.ts    # Color/token normalization, Haversine, Jaccard, cosine, time scoring
│   │   ├── matching.ts              # Attribute similarity, candidate filtering, grounded match evidence
│   │   ├── validation.ts            # Client Zod form schemas and input length limits
│   │   ├── imageCompression.ts      # Client-side image compression for Firestore-only media (< 500 KB)
│   │   └── dataService/             # Modular Firestore domain services (re-exported via index.ts)
│   │       ├── shared.ts            # ItemSubmissionError, ID generation, missing-index fallback, merge utils
│   │       ├── items.ts             # Atomic report creation (public + private + media), pagination, search
│   │       ├── matches.ts           # Candidate matching pipeline, Gemini reasoning, investigation agent
│   │       ├── claims.ts            # Ownership claims, 3-attempt lockout, human reporter approval/rejection
│   │       ├── notifications.ts     # Deduplicated in-app notifications with 10-minute cooldown window
│   │       ├── recovery.ts          # Recovery Hubs, handover scheduling, chain-of-custody audit trail
│   │       └── index.ts             # Backward-compatible barrel export
│   ├── contexts/                    # AuthContext, LanguageContext (EN/HI/TE), DetectiveAgentContext
│   ├── hooks/                       # useFocusTrap (WCAG AA keyboard modal accessibility)
│   ├── components/
│   │   ├── report/                  # PhotoUploadSection, PrivateDetailsSection, ReportSuccessView, reportErrorUtils
│   │   ├── claims/                  # ClaimCard (claimant inputs, finder private clue, human review controls)
│   │   ├── recovery/                # HubRegistrationForm, RecoveryRecordCard
│   │   └── ...                      # AppShell, EvidencePanel, HandoverCodePanel, LocationPicker, NearbyReportsMap
│   ├── pages/                       # LandingPage, DashboardPage, ReportItemPage, MyReportsPage, MatchesPage, ClaimsPage, RecoveryHubsPage, NotificationsPage
│   └── types/
│       └── findora.ts               # Core domain TypeScript interfaces and status union types
├── firestore.rules                  # Zero-trust Firestore security rules (owner-only writes, private clues, claims)
├── storage.rules                    # Hardened Storage rules (image-only MIME, 5 MB limit)
└── tests/                           # Vitest + React Testing Library + axe-core WCAG AA test suites
```

## 2. Core Data Flow

1. **Authentication**: Users sign in via Firebase Google Authentication (`AuthContext`). Every call to `/api/*` attaches a fresh Firebase ID token (`Authorization: Bearer <token>`), which `server/authMiddleware.ts` verifies cryptographically against Google's remote JWKS using `jose`.
2. **Item Reporting & Firestore-Only Media**:
   - `ReportItemPage` validates inputs with `reportItemFormSchema` and optionally compresses photos client-side (`imageCompression.ts`) to stay within Firestore document bounds (`< 500 KB`).
   - `createItemReport` calls `/api/ai/extract` for multilingual (English, Hindi, Telugu) canonical English attribute extraction, then atomically writes `items/{itemId}`, `items/{itemId}/private/details`, and `items/{itemId}/media/{mediaId}` in a single Firestore `writeBatch`.
3. **Grounded Candidate Matching**:
   - `runMatchingForItem` queries opposite-type active reports, pre-filters by category, distance radius, and timeline (`matching.ts`), and combines deterministic similarity + distance + timeline scores with server-side Gemini reasoning (`/api/ai/match-reasoning`).
   - Every persisted match includes grounded `supporting`, `conflicting`, and `missing` evidence arrays and triggers deduplicated `match_found` notifications.
4. **Blind Ownership Verification**:
   - `startOwnershipClaim` generates 3 non-revealing verification questions (`/api/ai/verification-questions`) vetted by `server/leakGuard.ts` so private clues are never disclosed.
   - Claimants have a maximum of 3 attempts before lockout. The original found-item reporter retains exclusive human approval/rejection authority (`reviewClaimDecision`); AI output is strictly advisory.
5. **Recovery Hub & Cryptographic Handover**:
   - Approved claims can schedule a Recovery Hub custody record (`scheduleRecoveryHandover`).
   - Owners issue a time-limited, HMAC-hashed 6-character code and QR payload (`/api/handover/issue`). Finders or authorized hub staff verify the code (`/api/handover/verify`) with brute-force lockout and non-self-verification enforcement, writing an immutable `handoverProof` to the recovery audit trail.

## 3. Error Handling & Security Boundaries

- **Unified Error Model (`src/lib/errors.ts`)**: `AppError` categorizes failures (`authentication`, `authorization`, `validation`, `network`, `database`, `ai_service`, `rate_limit`, `not_found`, `conflict`, `internal`), separates internal diagnostics from `userMessage`, and is extended by `ApiClientError`, `ItemSubmissionError`, and `GeminiSetupError`.
- **Prompt Injection Defense (`server/geminiCore.ts`)**: All untrusted user fields are sanitized and enclosed in XML tags (`<untrusted_...>`), paired with an explicit system policy instructing Gemini to treat tagged content strictly as data.
- **Secret Isolation**: `GEMINI_API_KEY` and `HANDOVER_CODE_SECRET` exist exclusively in the Node.js server environment and are stripped from any logged or returned error via `redactSecrets`.

## 4. Quality & Verification Tooling

- **TypeScript**: `strict: true`, `noUncheckedIndexedAccess: true`, `noImplicitReturns: true` (`npm run typecheck`).
- **ESLint**: Flat config (`eslint.config.js`) combining `typescript-eslint`, `eslint-plugin-react-hooks`, `eslint-config-prettier`, and `@firebase/eslint-plugin-security-rules` (`npm run lint`, `npm run lint:rules`).
- **Prettier**: Consistent formatting enforced across TS/TSX, CSS, JSON, and Markdown (`npm run format:check`).
- **Testing**: Vitest + React Testing Library + `axe-core` WCAG 2.1 AA audits (`npm test`, `npm run test:coverage`).
