# Release readiness review — 15 October 2026

**Base:** `main` at `ec990fb55`, which is also what production runs (Deploy run
38805738203, 20:54Z today).
**Method:** seven read-only discovery passes (limitations and plans, code markers,
GitHub and CI, security and operations, release packaging, product completeness,
test health), every sharp claim re-checked against the tree by the author before
it was kept. Claims that could not be confirmed are marked *unverified*. The
decisions in this document are the author's, not the discovery passes'.

## Verdict

Nessie is **not releasable today as the product the website sells**: self-serve,
paid Nessie Cloud at €3 per user per month plus credits, with downloadable
desktop, executor and Android clients. It **is** live and continuously deployed
as an invite-only hosted beta, and the layers a beta depends on (sessions,
rate limiting, secrets, egress, the audit chain, the deploy pipeline) are in
good shape.

What separates the beta from a release is not missing features. It is:

- nobody can recover the data if the Hetzner box dies — no backup exists;
- nobody is paged when production breaks — no monitoring or server-side error
  reporting exists;
- two production incidents this week left runs stuck forever with Stop inert,
  and one tranche in four of the fix has merged;
- the legal pages say "this is a draft" and hide 23 placeholders;
- a stranger cannot buy it, and the public install page's commands all fail;
- the written record (limitations register, plans, issues) is stale enough that
  it cannot be used to judge readiness without re-verification.

### The bar this review judges against

"Open beta" — the smallest release that matches what the website promises:

1. Hosted Nessie Cloud open to self-serve sign-up, paying with credits.
2. One stable tagged release of the desktop app, the executor and the Android
   APK, with a working updater and working install instructions.
3. An operator can find, help, suspend and remove a customer organisation, and
   the company can meet a deletion or export request.
4. Production data survives a host loss, and a human is told when production
   is down.

Explicitly **after** this bar: iOS App Store and Google Play, SAML and SCIM,
row-level security, per-tenant keys, SOC 2, retention and legal hold. Those are
the enterprise roadmap, not the release.

## What is already in place

Verified in code or workflow runs; listed so the rest of the document is read
against the right baseline.

- **Deploy.** Exact-SHA gated promotion; health-gated blue-green replica swap
  that keeps the old replica when the new one fails; the three public URLs are
  probed after the swap (`infrastructure/compose/redeploy.sh:320-388,462-486`).
  Last 15 Deploy runs green; production is at main's tip.
- **Auth.** UOA SSO only outside local mode; password and local user creation
  refused with 403 outside local; rotating refresh families with reuse
  detection; Origin checks on every cookie-bearing route; Postgres-backed rate
  limiting with a per-IP floor on every public route and per-account buckets on
  login (`docs/rate-limiting.md`).
- **Secrets and encryption.** Versioned AES-GCM key ring that fails closed when
  missing outside local; no hardcoded defaults found; MCP and OAuth secrets in
  Postgres under the ring; Infisical optional for user vaults.
- **Egress.** IP-pinned `safeFetch`/`pinnedFetch` with an ESLint ban on global
  `fetch` and a ~40-entry justified allowlist.
- **Audit.** Per-organisation SHA-256 chain, with Verify integrity and Export
  reachable at `/admin/security/audit`.
- **Billing.** A complete UOA proxy: credits, top-ups, auto top-up, recurring
  add-ons, statements, cycles, invoices, region; run credit caps are UOA-held.
- **CI.** Twelve required checks, immutable migrations replayed from a baseline
  on every API change, a scripted-LLM full-pipeline smoke in single and
  two-instance form, seven admin locales linted for missing or copied strings.
- **Edge channel.** Signed Windows desktop and executor builds refreshed from
  main (`desktop-edge`, `executor-edge`).
- **Code hygiene.** Two real `TODO` comments in the whole scoped tree, no
  `@ts-ignore` or `@ts-expect-error`, no unconditionally skipped test, no
  runtime feature-flag framework and nothing in the product gated off behind
  a preview switch (the 38 `NESSIE_*_E2E_FIXTURE` switches are build-time
  fixture entries for headless suites, omitted from ordinary bundles).

## Blockers — do before the release

Effort: S under a week, M one to four weeks, L longer. "Decision" lines are
this review's calls.

### B1. Backups with a tested restore

- **Finding.** No database or object-storage backup exists anywhere in the
  repository: no script, cron, compose job or operations doc. `pg_dump` appears
  only in a hand-run step of the August runbook
  (`docs/plans/2026-08-15-deploy-readiness.md:201-204`). The June roadmap notes
  the host disk has already filled once and crashed Postgres.
- **Decision.** Nightly encrypted `pg_dump -Fc` plus a MinIO bucket mirror to
  off-host storage, 30-day retention, a pre-migration dump inside
  `redeploy.sh`, one executed restore drill against a throwaway container, and
  a stated RPO (24 h) and RTO (2 h) in `docs/deployment/operations.md`. Effort S–M.

### B2. Monitoring, paging and server-side error reporting

- **Finding.** Sentry is wired in the admin only
  (`admin/src/lib/error-reporting.ts`; `VITE_SENTRY_DSN` in the prod compose).
  API and worker have no error reporter, no metrics, no uptime probe, no
  alerting of any kind; the portable monitoring plan is "not deployed"
  (`docs/plans/2026-10-14-portable-resource-monitoring.md:3-4`). The worker is
  the only service in `docker-compose.prod.yml` without a healthcheck
  (lines 252-311).
- **Decision.** Buy, do not build: Sentry (or equivalent) in API and worker; an
  external uptime check on `api/health/ready`, `app.nessie.works` and
  `nessie.works` that pages a phone; a worker heartbeat alert from the existing
  `/api/ops/health` data; a disk-usage alert on the host; a compose healthcheck
  for the worker. Effort S.

### B3. Run liveness — finish tranches 2 to 4

- **Finding.** Two production incidents on 12 October: a run stuck `running`
  for ever behind an unsettled budget reservation (577 retries in twenty
  minutes), and a run stuck `pending` that parked every later message in its
  thread. Stop wrote a flag only a live loop reads
  (`docs/plans/2026-10-12-run-liveness-and-ownership.md:8-22`). Only the
  foundation tranche has merged (PR #1286, 13 October); no recovery backstop
  exists in `worker/src/control/`, and the plan's own acceptance ("recovery on
  deploy, no manual step") is unmet.
- **Decision.** Blocker. This is the core loop; a release cannot ship a product
  where a deploy can strand a conversation permanently. Effort M.

### B4. The live journeys that failed on 13 October

- **Finding.** The email-journeys evaluation on the production image recorded
  three FAIL, two BLOCKED and two PARTIAL (`docs/testing/email-journeys-20261013.md:26-35`):
  binding a same-team agent to a standalone channel failed on a team-id
  comparison; Project Docs showed nothing and New → Space did nothing; the
  Designer was blocked first by an inherited model connection and then by
  document reauthorisation; the support-escalation mailbox selector excluded
  a granted agent; the PA added prose after cards. Some repairs are reported as
  delegated; none is confirmed on production.
- **Decision.** Re-run that guide on production after the repairs land, and
  treat a PASS there as the exit criterion. Effort M including fixes.

### B5. Legal text and company facts

- **Finding.** `/terms` and `/privacy` open with "This is a draft … has not
  been reviewed by a lawyer and Nessie has not launched"
  (`web/src/pages/privacy.tsx:11-13`, `terms.tsx:8-9`). Twenty-three
  `n-placeholder` blocks hidden by CSS hold the registration number, registered
  office, VAT, DPO, effective date, retention periods, sub-processor list and
  transfer mechanisms. Neither page is linked from the sign-in surface.
- **Decision.** Blocker for any paid public release; not for continuing the
  invite beta. Needs a lawyer pass, a real sub-processor list (Hetzner, UOA,
  inference providers via Ledger, Google, SES, Twilio, Meta, Browserbase,
  Sentry), a DPA, and links from sign-in and the app. Effort S internal plus
  external review.

### B6. The commercial path, decided and verified live

- **Finding.** Three stories coexist: the website sells self-serve Nessie
  Cloud at €3 per user per month plus €10 per TB, with "Request an invitation"
  as a `mailto:` CTA (`web/src/home/content.ts:27,161-186`); the sign-in page
  says "Private beta · invite only" (`admin/src/i18n/locales/en-GB/auth.json:3`);
  Clients promises "Try Clients free for a month" and records that promise only
  in `localStorage` "until the paid section exists server-side"
  (`admin/src/components/features/comms/setup/clients-setup-state.ts:30-34`).
  UOA is configured to let a new person create an organisation and team, but
  whether UOA admits an uninvited stranger to the `nessie` product is
  *unverified* (it lives in UOA). The question "does new-tenant creation need
  a billing gate before GA — currently any member may create one" is still
  open (`docs/plans/2026-08-31-first-login-workspace-provisioning.md:323-325`).
  The token-billing correctness acceptance spans five repositories and its
  evidence is "reported separately" (`docs/plans/2026-10-04-token-billing-correctness.md:30-33`).
- **Decision.** Launch as self-serve open beta, because the plumbing exists and
  invite-only contradicts the website. Before that: verify on production with a
  fresh identity that sign-up, billing confirm, a real credit purchase in the
  provider's test mode and the first run all work; make the Clients trial a
  UOA entitlement or remove the sentence; align the three pricing stories;
  close the new-tenant billing-gate question; file the billing-correctness
  evidence in the repo. Effort M, partly in UOA. **This is the one decision
  the owner has to confirm**, because invite-only remains a legitimate choice
  that removes B5's urgency.

### B7. Organisation and account lifecycle

- **Finding.** No route deletes an organisation or an account; no per-user or
  per-organisation export exists (only audit-log and spreadsheet exports); no
  retention policy; `AuditLog` and `BudgetAlert` cascade on organisation delete
  while ledger rows deliberately survive it (`docs/known-limitations.md` L17).
  A Czech company selling to EU customers must answer Article 17 and 20
  requests from day one.
- **Decision.** Ship an operator-run, audited organisation deletion (storage
  prefix, secrets, UOA references, with the L17 retention choice written into
  `docs/standards/customer-billing.md`) and a per-organisation export bundle
  first; a self-serve button later. Account deletion is UOA's; Nessie must
  erase its references when UOA reports the subject gone. Effort M.

### B8. Operator tooling

- **Finding.** Super-admin is a boolean "granted out-of-band" with no grant
  script (`api/prisma/schema.prisma:1364`). No cross-organisation lookup route,
  no suspend or disable, no global list of active or stuck runs; stuck runs are
  only reachable per conversation. Support is "by email".
- **Decision.** Minimum for a support desk: organisation lookup by slug, email
  or id; `Organization` suspension checked at login and at run admission; a
  super-admin page of active runs older than a threshold with Stop; a documented
  grant command for `superAdmin`. Effort S–M.

### B9. Finish the team data boundary

- **Finding.** The team-model standard names the areas whose reads are "still
  organisation-wide": executors and standing policies, the agent and executor
  catalogues, local usage by team, run timings and file usage, overview counts,
  presence and statuses, favourites, the remaining alerts, uploads and avatars
  (`docs/standards/team-model.md:274-275`). The standard calls each "the defect
  being fixed, never licence".
- **Decision.** Executors, standing policies, uploads and avatars are blockers:
  they expose one team's machines and files to another team in the same
  organisation. Counts, presence and favourites are second wave. Effort M.

### B10. Supply chain and container hygiene

- **Finding.** 204 open Dependabot alerts (4 critical, 99 high, all in
  `pnpm-lock.yaml`), with Dependabot updates, code scanning and secret scanning
  disabled and no audit step in any workflow. Of the four criticals, three are
  development-only (`tinypool` via vitest, `shell-quote` via
  react-devtools-core) and one reaches runtime through Express pulled in by
  `@modelcontextprotocol/sdk` (`proxy-addr`). The highs include `fastify` ×4,
  `undici` ×3, `@fastify/busboy` ×2, the MCP SDK's OAuth credential leak,
  `nodemailer` ×2 and `sharp` ×2. No Dockerfile sets `USER`; base images are
  floating tags (`node:22-slim`, `nginx:alpine`).
- **Decision.** Resolve every high and critical on a runtime path, enable the
  three GitHub security features, add a `pnpm audit --prod --audit-level=high`
  step to Lint, run app and gateway images as a non-root user, pin bases by
  digest. Effort S–M.

### B11. One stable release, and an install page that works

- **Finding.** No stable GitHub release has ever been published; all three
  releases are pre-releases. The `v0.1.3` release run has been waiting on the
  `direct-download-release` environment approval since 27 September, and the
  tagged tree is now 18 days old. The desktop updater, the APK link on the
  website and the sign-in page all read `releases/latest/download/…`, which is
  404. A stable Windows desktop built from the tag would be version `0.1.1`,
  lower than the installed edge `0.1.1884`, and Windows Installer refuses the
  downgrade (`desktop-windows.yml:236-238` versus `scripts/release-components.mjs`).
  The public page `nessie.works/docs/executor-setup` gives Homebrew, APT/RPM
  and WinGet commands; the tap repository does not exist,
  `packages.nessie.works` does not answer and the WinGet manifest was never
  submitted. Inside the product, the Computers page offers no download on any
  platform: its manifest is empty and every tile says "Coming soon", with a
  comment dated 6 October explaining that the only signed MSI sits in a private
  repository (`admin/src/components/features/executors/home/computer-downloads.ts:10-27`);
  the sign-in page's iPhone and iPad tile says the same
  (`packages/sign-in-surface/src/AppDownloads.tsx:75`). The admin links to
  `nessie.works/docs/ai-models`, which is not in the web page registry.
- **Decision.** Adopt `0.1.<build>` for the desktop as the component plan
  recommends; cancel the stale run, retag from current main and approve;
  publish the executor assets somewhere a stranger can reach (a public
  release or the package repository) and fill the Computers manifest in the
  same change; create the tap, host the package repository and submit WinGet
  before the release, and until then remove the commands from the public page;
  fix the dead link. Effort S, mostly operator steps.

### B12. Make the written record truthful

- **Finding.** `docs/known-limitations.md` still says "as of 2026-07-23";
  L11 (device token transfer) and L14 (per-process bootstrap token) are fixed
  in code but listed open; L13 and L22 cite files that moved or changed.
  `docs/implementation-phases.md` still marks eight items "NOT FIXED" that the
  register itself resolves. Roughly 35 plans whose work has merged sit outside
  `docs/done/`. `AGENTS.md` is 999 lines against a 1000-line lint cap and broke
  main's Lint and Build three times this week. The issue tracker holds 191
  open issues with no milestone; the five `p0-critical` issues (#5–#8, #22)
  describe April code that the register records as resolved; four are test
  noise.
- **Decision.** One sitting: refresh the register, move the finished plans,
  split `AGENTS.md` into an overview plus chapters, close the resolved and noise
  issues, and label what remains as release, post-release or won't-fix. Nothing
  else in this document can be re-judged until this is done. Effort S.

## Second wave — before announcing publicly

Not blockers for opening the beta, but each would embarrass a public launch.

- **Transactional email.** Alerts and @mentions reach people by push only; no
  email digest exists. Invitation emails are UOA's; their branding and language
  are *unverified*.
- **Copy and naming.** Internal names in user-facing strings (Jev, Kelpie,
  Ledger, DeepWater); the channel Files tab still says "Attachment upload is
  the next backend step" (`channels.json:337`); the sign-in pitch ("Ask your
  CTO. Get a pull request.") contradicts the website's "AI employees".
- **End-user documentation.** The five public docs pages cover install, API,
  MCP and executors; there is no guide to channels, agents or approvals and no
  public changelog. The website is English only against seven app locales.
- **Store readiness.** No `PrivacyInfo.xcprivacy`; iOS bundle `com.km.nessie`
  versus Android `com.unlikeotherai.nessie`; a debug sentence in
  `NSLocalNetworkUsageDescription`; no privacy URL in any manifest; no store
  assets. iOS waits on the Apple account and the failed EAS job; Play has no
  upload.
- **CI truth.** A typical main push runs one test leg and replays the rest
  from cache; the nightly forced full run failed four of the last nine nights
  (executor session timing twice, a Linear lock-timeout test twice) and a red
  nightly notifies nobody and blocks nothing. Fix the two flakes, notify on a
  red nightly, set `CHROMIUM_PATH` so the cloud-browser fence test stops
  skipping.
- **Browser suites.** 178 local-only suites with no record of when any last
  passed. Choose about fifteen release-critical journeys and run them on a
  schedule on Maxis with a recorded result, per the testing standard's rule
  that UI suites stay out of GitHub Actions.
- **Register items worth closing now.** L21 route tests for security-sensitive
  untested routes; L20 params validation plus an error handler; L24 lint
  `api/test`; L4 single active membership; L13 one revocation authority; L10
  shrink the policy seed to what is consulted; L18 decide `resource_locks`;
  L2 mid-connection membership revocation.
- **Uploads.** Client-supplied MIME is stored as-is; add a magic-byte check for
  anything served inline; decide on malware scanning.
- **Rule-zero orphans.** Routes with no doorway and no internal caller:
  dashboard sharing grants (`api/src/routes/dashboard-sharing-routes.ts:99-128`,
  nothing in the dashboards UI calls them), `/api/plans`, `/api/resource-locks`
  (register L18), `/api/capabilities/sessions` (the worker reads sessions,
  nothing creates them), `GET /api/experience/stats`, and the dead
  `billing.seats.*` strings ("Preview only — no seat model exists"). Decide
  each in one pass: give it a doorway or delete it. WhatsApp "Not available
  yet" in Add channel is honest copy, not an orphan.
- **File size.** Seventy source files exceed 500 physical lines (largest
  `executor/packages/protocol/src/executor.ts` at 1377 and `worker/src/control/workflows.ts`
  at 1224); the lint counts code lines and grandfathers fifteen, so the cap
  in `AGENTS.md` is softer than it reads. Not a release matter, but the
  allowlist should keep shrinking.

## Explicitly after the release

SAML 2.0 and SCIM, IdP group-to-role mapping, MFA step-up, Postgres RLS or a
query-extension backstop, per-tenant keys and BYOK, configurable retention,
legal hold and SIEM forwarding, SOC 2, a Postgres standby and DR drill, Helm or
real IaC, PgBouncer and load testing. All are in
`docs/plans/2026-06-14-enterprise-readiness-roadmap.md`; none should hold the
open beta.

## Sequencing

- **Wave 1 — this week, no product code.** B1 backups, B2 monitoring, B10
  hygiene, B12 record, B11 numbering decision and retag.
- **Wave 2 — two to three weeks of product work.** B3 liveness, B4 journeys,
  B7 lifecycle, B8 operator tooling, B9 boundary.
- **Wave 3 — in parallel with outside parties.** B5 legal, B6 commercial
  verification in UOA and on production, store preparation.
- **Gate.** Add a "Go-live gate" section to `docs/releasing.md` listing B1–B12
  with the evidence each needs; the release is the commit at which every line
  has its evidence.

## Decisions the owner has to confirm

1. **Self-serve open beta or invite-only launch** (B6). This review recommends
   self-serve; invite-only is defensible and softens B5.
2. **Desktop version scheme** `0.1.<build>` (B11), which makes the stable
   build install over edge.
3. **Hosted services for backups and monitoring** (B1, B2): off-host storage,
   Sentry for the server side, an uptime service. This is a spend decision.

## Corrections to earlier assessments

Readers of the June roadmap and the corporate usability assessment should not
re-litigate these; they have since been done and were re-verified today:
Postgres-backed rate limiting with per-account login buckets; security response
headers; the versioned encryption key ring (L12); the tamper-evident audit chain
and its UI; approval suspend and resume in the worker
(`worker/src/run/execute/approval-suspend.ts`); the persisted bootstrap token
(L14); device-token ownership proof (L11); budget alerts (L8); context
compaction (L6); human task assignment; the legacy single-user `src/` server is
gone. One discovery pass reported that deploys have no post-promotion health
gate; that is wrong — `redeploy.sh` health-gates each replica and probes the
three public URLs after the swap. What is missing is what happens *between*
deploys (B2).

## Evidence index

- Limitations and plans: `docs/known-limitations.md`;
  `docs/plans/2026-10-12-run-liveness-and-ownership.md`;
  `docs/plans/2026-10-13-uoa-identity-authority-debt.md`;
  `docs/testing/email-journeys-20261013.md`.
- Security and operations: `api/src/lib/refresh-cookie.ts`,
  `api/src/routes/auth-rate-limit.ts`, `packages/config/src/encryption-key-ring.ts`,
  `packages/db/src/audit-chain.ts`, `infrastructure/docker/Dockerfile.*`,
  `infrastructure/compose/docker-compose.prod.yml`, `infrastructure/compose/redeploy.sh`.
- Release packaging: `.github/workflows/release.yml`, `desktop-windows.yml`,
  `windows-edge.yml`, `executor-cli.yml`, `docs/releasing.md`,
  `docs/releasing-executor-packages.md`, `docs/plans/2026-09-26-component-releases.md`.
- Product: `web/src/pages/{privacy,terms}.tsx`, `web/src/home/content.ts`,
  `admin/src/components/features/comms/setup/clients-setup-state.ts`,
  `admin/src/i18n/locales/en-GB/{auth,channels}.json`.
- Tests and CI: `docs/standards/testing.md`, `scripts/ci-tests.mjs`,
  `scripts/ci-scope.mjs`, `.github/workflows/ci.yml`, `docs/testing/browser-suites.md`.
- Code markers and doorways: `admin/src/components/features/executors/home/computer-downloads.ts`,
  `api/src/routes/dashboard-sharing-routes.ts`, `api/src/routes/plans.ts`,
  `api/src/routes/resource-locks.ts`, `api/src/routes/capabilities.ts`,
  `admin/vite.config.ts:37-74` (fixture switches), `eslint.config.js:684-708`
  (size allowlist).
- GitHub state as of 21:10Z: 191 open issues, 1 open PR, 286 PRs merged in 14
  days, 35 of the last 40 main CI runs green, Deploy 15 of 15, Dependabot
  204 open.
