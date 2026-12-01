# QA-4 Apply Pilot Extension Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One Chrome extension, "Apply Pilot", that keeps job capture and adds Quick Apply's Fill: Apply on the job's Apply page opens the employer's form, the extension reads it, fills the empty fields from the run's current answer packet, and a side panel shows every answer and its source. The user presses Submit.

**Architecture:** The existing protected world (`installProtectedBrowserWorld`) is injected unchanged, as a file, into Chrome's isolated world of the one tab the user opened with Apply. A thin content script drives its capability. The service worker holds the token and makes every API call. The server does all hashing: it already recomputes field keys from the raw report, and a new bindings route returns the writer bindings from the existing correlation code. The run APIs accept a new extension token scope alongside the session cookie; every service call stays owner-scoped.

**Tech Stack:** Chrome MV3 (service worker, `chrome.scripting`, `chrome.sidePanel`), TypeScript bundled with esbuild 0.28.2 (already installed through tsx; added as an explicit devDependency), Next.js 16 route handlers, `node:test`, Playwright 1.62.1 `launchPersistentContext` with `--load-extension`.

**Spec:** `docs/superpowers/specs/2026-11-30-quick-apply-design.md` (§3 "For each job", §4, §6, §7 QA-4). Decision D039.

## Global Constraints

- Apply Pilot never activates the employer's Submit, never navigates the employer tab, and never touches logins, CAPTCHAs or email codes.
- Fill writes only into empty fields (the world returns `PRESERVED_EXISTING` otherwise) and only on the exact form the user opened with Apply.
- Hosts: the Apply Pilot origin, plus `boards.greenhouse.io`, `job-boards.greenhouse.io`, `jobs.lever.co`, `jobs.eu.lever.co` and `jobs.ashbyhq.com`. Nothing else.
- `lib/application-browser/protected-browser-world.ts` is not changed by QA-4. Its seal digest stays as it is.
- QA-2 (#113, #116) owns `fill-orchestration.ts`, `form-inspection-controller.ts`, `form-inspection-correlation.ts`, `protected-browser-session.ts`, `same-origin-client.ts` and `fill-attempt-domain.ts`. QA-4 imports from them but does not edit them.
- No schema change. Scopes are a `String[]` on `BrowserCaptureToken`; the Apply ticket is a signed value, not a row.
- Synthetic data only. Tests never reach the internet. Agents never open employer pages.
- Owner-facing copy: "Written by Apply Pilot — check it", "Did it go through?".
- Old gates stay (Fill switch, per-answer approval, one Fill per run). QA-5 removes them for extension runs.

## Security design (the new trust boundary)

### Token

- **What it is.** A `BrowserCaptureToken` row named `Apply Pilot extension`, with scopes `JOB_CAPTURE` and the new `APPLICATION_RUN_FILL`. The manual token form in Settings never grants `APPLICATION_RUN_FILL`, so only the extension's sign-in can hold it.
- **How it is issued, with no codes.** The service worker calls `POST /api/browser-extension/session` with the browser's own Apply Pilot cookie (`credentials: "include"`). The route requires:
  - the signed-in session (`requireUserId`);
  - an `Origin` header equal to `chrome-extension://<id>` for an allowed extension ID (the unpacked build's fixed ID from its manifest `key`, plus any in `APPLY_PILOT_EXTENSION_IDS`). Web pages cannot set that header, and the response carries no CORS grant for any web origin.
  - a rate limit of 10 a minute per user.
- **Lifetime.** 8 hours. The service worker mints a new one silently when it gets a 401 and the cookie session is still good. The plaintext lives only in the service worker's `chrome.storage.session` (memory, cleared when Chrome closes). Content scripts, the side panel and pages never see it.
- **Revocation.**
  - At most 3 live extension tokens per user; minting a fourth revokes the oldest.
  - `DELETE /api/browser-extension/session` revokes the presented token (the extension's "Sign out").
  - Settings → Integrations already lists and revokes every browser token, including these.
  - Signing out of Apply Pilot stops new tokens; a live one runs out within 8 hours.
- **What it can reach.** Only run routes, and only through `requireApplicationRunActor`, which resolves the token to its `userId`. Every service function already filters by `userId` and `runId`, so another user's run is a 404. A bearer header that is present but invalid or lacks the scope is a 401, with no fallback to the cookie.
- **Proxy.** `proxy.ts` rejects `/api/*` without a cookie. It lets a `Bearer jmc_…` request through only on an explicit allowlist: `/api/browser-capture/**`, `/api/browser-extension/**` and the run routes the extension uses. The route handlers do the real check.

### Apply ticket

- Apply is a link to `/apply-go/<runId>?t=<ticket>`. The ticket is `HMAC-SHA256(AUTH_SECRET, "apply-press:v1\0" + userId + "\0" + runId + "\0" + expiresAtSeconds)`, valid for 12 hours, rendered into the user's own Apply page.
- `/apply-go/<runId>` checks the session, the ticket and that the run is the user's. It returns a small page with `Referrer-Policy: no-referrer` and a meta refresh to the run's exact `applyUrlSnapshot`. Without the extension this is just "open the application".
- With the extension, the service worker sees the tab commit the `/apply-go/` URL on the Apply Pilot origin and arms that tab. It sends `{ runId, ticket }` to `POST /api/browser-extension/applies`, which verifies the ticket against the token's own user. The response is the run's exact target and versions.
- A page on another site cannot forge the ticket, and the employer never sees the run ID: there is no referrer and no change to the employer URL.

### Message passing

- **Page ↔ extension: no channel.**
  - No `content_scripts` in the manifest; nothing runs on any page until Apply arms a tab.
  - No `web_accessible_resources`.
  - `externally_connectable` is `{ "ids": [], "matches": [] }`, so no web page or other extension can call `chrome.runtime`.
  - No `window.postMessage`, no `world: "MAIN"`, no DOM events used as signals.
- **Service worker → content script.** `chrome.scripting.executeScript({ target: { tabId, frameIds: [0] }, files: ["dist/protected-world.js", "dist/form-filler.js"] })` in the default isolated world, into the armed tab only, after its URL exactly equals the run's target. Commands then go by `chrome.tabs.sendMessage(tabId, msg, { frameId: 0 })`. The content script accepts a message only when `sender.id === chrome.runtime.id` and `sender.tab` is absent (that is, it came from the service worker).
- **Content script → service worker.** Results go back only as `sendResponse` replies. The service worker's `onMessage` accepts messages from its own pages (side panel, popup) only when `sender.id === chrome.runtime.id` and `sender.url` starts with the extension's own origin. It never registers `onMessageExternal`.
- **Service worker ↔ API.** `fetch` to the configured Apply Pilot origin with `Authorization: Bearer`. The content script never calls the API.

### Host permissions

- `host_permissions`: `https://apply-pilot-sepia.vercel.app/*`, `http://localhost:3000/*`, `https://boards.greenhouse.io/*`, `https://job-boards.greenhouse.io/*`, `https://jobs.lever.co/*`, `https://jobs.eu.lever.co/*` and `https://jobs.ashbyhq.com/*`.
- `permissions`: `storage`, `scripting`, `sidePanel`, `activeTab` (job capture reads the active tab only after a click, as today).
- The `http/https` optional host permissions are removed, so Chrome's warning names only those sites.

### Prohibited actions

- The content script bundle contains no `click(`, `submit(`, `requestSubmit`, `dispatchEvent`, `location`, `window.open`, `history.`, `focus(` or `.form` access. A source-policy test pins this on the built files.
- The world's writer already refuses submit buttons, hidden fields and non-empty fields; QA-4 reuses it unchanged.
- The service worker never calls `chrome.tabs.update`, `chrome.tabs.reload`, `goBack` or `chrome.scripting` with `func`. It calls `executeScript` only with the two files above.
- Logins, CAPTCHAs and email codes: the extension acts only on the armed tab while it is on the exact run URL. If the employer redirects (to a login, a CAPTCHA or another address), the URL no longer matches, and the extension stops and says so.

### Hidden guards kept (and QA-5's seams)

| Guard | Where it is enforced |
|---|---|
| Exact target | `exactRunTarget(tabUrl, run.applyUrl)` in the service worker, then the server's own check of `observedUrl` on publish and on bindings |
| Owner isolation | Token → `userId`; every service query is `{ id: runId, userId }` |
| Current packet | `acquireFillAttempt` checks packet version, hash and form fingerprint; the content script checks the acquisition's `formFingerprint` equals the bindings' and re-verifies the report is unchanged before writing |
| Existing values kept | The world's writer (`PRESERVED_EXISTING`) |
| One Fill per Apply press | The service worker fills an armed tab once per arming. The server's existing one-Fill-per-run rule also still holds. |

Seam for QA-5: `requireApplicationRunActor` returns `{ userId, kind: "SESSION" | "EXTENSION", tokenId }`. QA-5 passes `kind` into `acquireFillAttempt` to skip the Fill switch, re-approval and once-per-run for extension runs. Until then the side panel names the gate that refused, and offers the existing per-answer approval.

## Review Focus

1. **The employer redirects the form** (Greenhouse `boards.` → `job-boards.`, or a login page). Expected: no read, no fill; the panel says the address changed. Pinned in Task 4 (`does not inject when the committed URL differs from the run target`).
2. **A field the user typed before the fill finished.** Expected: kept, and reported as "you'd already filled this". Pinned in Task 5 (`preserves a value typed before Fill`).
3. **The page changes after the read** (React re-render, an added question). Expected: no writes; the panel says "The form changed — press Apply again". Pinned in Task 5 (`stops without writing when the form changed after reading`).
4. **The token runs out mid-Apply.** Expected: one silent re-mint from the cookie session, then the call is retried once. Pinned in Task 4 (`re-mints once after a 401`).
5. **Another user's run ID in an Apply link** (a shared link, or a guessed ID). Expected: `/apply-go` 404s, `applies` 404s, and nothing is read. Pinned in Tasks 2 and 3.

---

## PR 1 — server: sign-in without codes, own runs only

### Task 1: Extension token scope and session sign-in

**Files:**
- Modify: `lib/security/browser-capture-token.ts` (add `extensionOnlyScopes`, make `requireBrowserCaptureToken` accept a prisma dependency)
- Create: `lib/browser-extension/session-token.ts`, `app/api/browser-extension/session/route.ts`
- Test: `tests/browser-extension-session-token.test.ts`

**Interfaces:**
- Produces:
  - `APPLICATION_RUN_FILL_SCOPE = "APPLICATION_RUN_FILL"`
  - `EXTENSION_TOKEN_NAME = "Apply Pilot extension"`, `EXTENSION_TOKEN_TTL_MS = 8 * 60 * 60 * 1000`, `MAX_ACTIVE_EXTENSION_TOKENS = 3`
  - `allowedExtensionOrigins(env: NodeJS.ProcessEnv): ReadonlySet<string>` (the manifest key's ID always included)
  - `mintExtensionSessionToken(deps: { prismaClient; now(): Date }, userId: string): Promise<{ token: string; expiresAt: Date; tokenId: string }>`
  - `createBrowserExtensionSessionHandlers(deps)` → `{ POST, DELETE }`

- [ ] **Step 1: Write the failing tests**
  - `mints a token with JOB_CAPTURE and APPLICATION_RUN_FILL that expires in 8 hours`
  - `refuses a request whose Origin is not an allowed extension` (no Origin; `https://evil.example`; another `chrome-extension://` ID) → 403, nothing created
  - `refuses without a signed-in session` → 401
  - `revokes the oldest live extension token when a fourth is minted`
  - `the Settings token form never grants APPLICATION_RUN_FILL` (POST `/api/browser-capture/tokens` with `includeAnswers: true` → scopes exactly `JOB_CAPTURE`, `APPLICATION_ANSWERS_READ`)
  - `DELETE revokes only the presented token`
- [ ] **Step 2: Run** `node --import tsx --test tests/browser-extension-session-token.test.ts` → FAIL
- [ ] **Step 3: Implement.** Store `sha256` hash and prefix as today; write `auditLog` `browser-extension-session.create`/`.revoke`.
- [ ] **Step 4: Run** → PASS
- [ ] **Step 5: Commit**

### Task 2: Run routes accept the extension token, for the owner's runs only

**Files:**
- Create: `lib/application-runs/http/run-actor.ts`
- Modify: `lib/application-runs/http/{form-inspection,answer-packet,fill-attempt,complete-by-user,get-run,answer-review}.ts (resolve-review stays session-only)` (dependency `requireUserId: (request: Request) => Promise<string>`; default wiring `requireApplicationRunUserId`), `proxy.ts`
- Test: `tests/application-run-extension-actor.test.ts`, `tests/proxy-extension-bearer.test.ts`

**Interfaces:**
- Produces:
  - `type ApplicationRunActor = { userId: string; kind: "SESSION" | "EXTENSION"; tokenId: string | null }`
  - `requireApplicationRunActor(request: Request, deps?): Promise<ApplicationRunActor>`
  - `requireApplicationRunUserId(request: Request): Promise<string>`
  - `EXTENSION_BEARER_PATHS: readonly RegExp[]` in `proxy.ts`

- [ ] **Step 1: Write the failing tests**
  - `a bearer token with APPLICATION_RUN_FILL resolves to its own user`
  - `a bearer token without APPLICATION_RUN_FILL is refused and does not fall back to the cookie`
  - `revoked and expired tokens are refused`
  - Cross-user, at route level with the real services and an in-memory prisma double: token for user A, run of user B → 404 on GET run, POST form-inspection, GET answer-packet, POST fill-attempt and POST complete-by-user; the service is never called with user B.
  - `proxy lets Bearer jmc_ through only on the allowlisted paths` (`/api/application-runs/<id>/fill-attempt` yes; `/api/jobs` no; `/api/application-runs` (create) no)
- [ ] **Step 2: Run** → FAIL
- [ ] **Step 3: Implement**
- [ ] **Step 4: Run** `npm test` → PASS (existing handler tests still pass: their `async () => "user"` fits the new signature)
- [ ] **Step 5: Commit**

### Task 3: Writer bindings, Apply ticket and `/apply-go`

**Files:**
- Create: `lib/browser-extension/writer-bindings.ts`, `lib/browser-extension/apply-ticket.ts`, `lib/browser-extension/http/{writer-bindings,applies}.ts`, `app/api/browser-extension/runs/[id]/writer-bindings/route.ts`, `app/api/browser-extension/applies/route.ts`, `app/apply-go/[runId]/route.ts`
- Test: `tests/browser-extension-writer-bindings.test.ts`, `tests/browser-extension-apply-ticket.test.ts`

**Interfaces:**
- Produces:
  - `buildExtensionWriterBindings(input: { report: unknown; authoritativeApplyHost: string }): Promise<{ formFingerprint: string; bindings: readonly ProtectedWriterTargetBinding[] }>`. It parses the report with the same schema the session uses, builds one slot per field and choice in report order, and calls `correlateProtectedApplicationFormExtraction` with a `sealWriterTargets` that captures the bindings.
  - `signApplyTicket({ secret, userId, runId, expiresAt }): string`; `verifyApplyTicket({ secret, userId, runId, ticket, now }): boolean` (constant-time)
  - `POST /api/browser-extension/runs/[id]/writer-bindings` `{ observedUrl, inspectionReport }` → `{ formFingerprint, bindings }`
  - `POST /api/browser-extension/applies` `{ runId, ticket }` → `{ run: { id, state, stateVersion, applyUrl, applyHost, formInspectionVersion, answerPacketVersion, jobTitle, company } }`
  - `GET /apply-go/[runId]?t=` → HTML with `Referrer-Policy: no-referrer`, `Cache-Control: no-store`, meta refresh to the exact target

- [ ] **Step 1: Write the failing tests**
  - `bindings equal the companion's correlation for the same synthetic report` (Greenhouse-, Lever- and Ashby-shaped reports, incl. a SELECT_ONE)
  - `bindings refuse an observedUrl that is not the run's exact target` → 409 `RUN_TARGET_MISMATCH`
  - `bindings for another user's run` → 404
  - `a ticket verifies only for its own user, run and time`; tampered, expired, other user, other run → false
  - `applies returns the run target for the token's own run and 404 for another user's`
  - `apply-go redirects only the owner, with no referrer` (other user → 404 page; bad ticket → 403 page; unsafe target → 409)
- [ ] **Step 2: Run** → FAIL
- [ ] **Step 3: Implement**
- [ ] **Step 4: Run** → PASS
- [ ] **Step 5: Commit, open draft PR 1 (base `main`)**

## PR 2 — the extension reads and fills the run's own form

### Task 4: One extension, its build and its service worker

**Files:**
- Modify: `browser-extension/manifest.json`, `browser-extension/popup.{html,js}`, `browser-extension/README.md`, `package.json` (`build:extension`, devDependency `esbuild@0.28.2`)
- Create: `scripts/build-browser-extension.ts`, `browser-extension/src/{service-worker,chrome}.ts`, `lib/browser-extension/{targets,api-client,tab-registry}.ts`, `browser-extension/dist/*` (built, committed)
- Test: `tests/browser-extension-manifest-policy.test.ts`, `tests/browser-extension-targets.test.ts`, `tests/browser-extension-api-client.test.ts`, `tests/browser-extension-build.test.ts`

**Interfaces:**
- Produces:
  - `SUPPORTED_APPLICATION_HOSTS` (the five hosts above), `APP_ORIGINS`
  - `exactRunTarget(tabUrl: string, runApplyUrl: string): boolean` (both through `parseExecutionTargetUrl`, then `url.href` equality)
  - `parseApplyGoUrl(url: string, appOrigin: string): { runId: string; ticket: string } | null`
  - `createExtensionApiClient({ appOrigin, fetch, tokenStore })` with `mintToken()`, `applies()`, `publishInspection()`, `writerBindings()`, `acquireFill()`, `finalizeFill()`, `answerPacket()`, `reviewAnswer()`, `completeByUser()`, each retrying once after a 401 re-mint
  - `dist/protected-world.js` = `protectedBrowserWorldBootstrapSource()`, byte for byte

- [ ] **Step 1: Write the failing tests**
  - Manifest: exact `permissions` and `host_permissions` lists; no `content_scripts`, no `web_accessible_resources`; `externally_connectable` locked; name `Apply Pilot`
  - `exactRunTarget` accepts only the identical canonical URL (query, path, host and scheme differences all refuse)
  - `re-mints once after a 401`, then gives up
  - Build: `dist/protected-world.js` equals the bootstrap source; a fresh build equals the committed `dist/`
  - Source policy on `dist/service-worker.js` and `dist/form-filler.js` (the prohibited list above; `executeScript` only with `files`)
- [ ] **Step 2–4: Fail, implement, pass**
- [ ] **Step 5: Commit**

### Task 5: Content-script reader and writer

**Files:**
- Create: `browser-extension/src/form-filler.ts`, `lib/browser-extension/fill-plan.ts`
- Test: `tests/browser-extension-fill-plan.test.ts`, `tests/browser/extension-fill.smoke.test.ts`, `tests/browser/extension-harness.ts`

**Interfaces:**
- Produces:
  - Content-script commands (service worker → tab): `READ` → `{ kind: "OK", report } | { kind: "ERROR", code }`; `SEAL { bindings }` → `"SEALED" | "INVALID"`; `WRITE { formFingerprint, fields }` → `{ steps, outcome, errorCode }`; `HIGHLIGHT { questions }`; `DISPOSE`
  - `planFillWrites(acquisition, bindingsFingerprint): readonly WriteRequest[]` (refuses on fingerprint mismatch, duplicate keys, unwritable types)
  - `stepsFromWriteResults(acquisition, results): FinalizeBody` (FAILED stops: later fields `NOT_ATTEMPTED`, outcome `STOPPED_EARLY`; error codes mapped as `fill-orchestration.ts` `mapWriterResult` does)

- [ ] **Step 1: Write the failing tests**
  - Unit: the plan/steps mapping above.
  - Browser, with the unpacked extension against synthetic Greenhouse, Lever and Ashby pages served by `context.route` (every other request aborted) and a local stub API on `localhost` that uses the real `buildNormalizedApplicationFormInspection` and `buildExtensionWriterBindings`:
    - `fills the empty approved fields and never presses Submit` (submit counter 0, `requestSubmit`/`submit` spies 0, one navigation only)
    - `preserves a value typed before Fill`
    - `stops without writing when the form changed after reading`
    - `does not inject when the committed URL differs from the run target`
    - `does nothing on a tab the user did not open with Apply`
    - `page scripts cannot reach the extension` (`chrome.runtime` absent in the page; the capability is not on the page's `window`; `postMessage` floods change nothing)
    - `another user's run in an Apply link fills nothing`
- [ ] **Step 2–4: Fail, implement, pass** (`npm run test:browser`)
- [ ] **Step 5: Commit, open draft PR 2 (base PR 1)**

## PR 3 — Apply button and side panel

### Task 6: The Apply button

**Files:**
- Modify: `components/apply-page/apply-page.tsx`, `app/(product)/jobs/[id]/apply/page.tsx` (render the ticketed link server-side)
- Create: `components/apply-page/apply-button.tsx`
- Test: `tests/apply-page-apply-button.test.ts`

- [ ] Shown when the run is READY, REVIEW_REQUIRED, FILLING or READY_FOR_USER_SUBMISSION. A plain `<a target="_blank" rel="noopener noreferrer">Apply</a>` to `/apply-go/...`. On click it records `OPENED` (for "Did you apply?") and opens "Apply on my own" so the copy-and-paste answers are there without the extension. The companion's step stays below it, as the owner's diagnostic. Existing styles only.

### Task 7: The side panel

**Files:**
- Create: `browser-extension/side-panel.{html,css}`, `browser-extension/src/side-panel.ts`, `lib/browser-extension/panel-model.ts`
- Test: `tests/browser-extension-panel-model.test.ts`, `tests/browser/extension-side-panel.smoke.test.ts`

**Interfaces:**
- Produces: `buildPanelModel({ packet, fillSteps, gate }): PanelModel` with rows `{ question, value | null, source, aiWritten, state: "FILLED" | "KEPT_YOURS" | "LEFT_FOR_YOU" | "NEEDS_APPROVAL" }`

- [ ] **Tests**
  - Every packet answer appears once, with its source label; AI-written rows (proposal marker or `MASTER_RESUME` + `requiresReview`) say "Written by Apply Pilot — check it".
  - Rows left for the user are listed and outlined on the form.
  - Each refused gate (`FILL_POLICY_DENIED`, `FILL_REVIEW_REQUIRED`, `FILL_NO_ELIGIBLE_FIELDS`, `FILL_ALREADY_IN_PROGRESS`, `FILL_STALE`) has plain copy saying what to do.
  - "Did it go through?" → Yes calls `complete-by-user` with `USER_PERSONALLY_SUBMITTED_ON_EMPLOYER_SITE`; Not yet does nothing.
  - Screenshots of the panel on each synthetic form, saved for the PR.
- [ ] **Commit, open draft PR 3 (base PR 2)** with install steps and screenshots.
