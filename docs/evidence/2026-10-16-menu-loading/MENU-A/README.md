# MENU-A review evidence

Branch: `codex/menu-a-channels`. Review target: `codex/channel-history-load`.
Product code tested: `aa471a2a9c3b56578433f580bac49a07ca6bab1b`.
Final browser harness tested: `284503bd06414449d40bf5f740d6f413fa92b997`.
The latter changes only the browser fixture/runner; product source is identical.
Evidence was captured on 2026-10-16. No production writes or private production
content were used.

## Results

- [x] Runtime focused gate: 15 tests passed, zero skipped, on Maxis.
- [x] Team-admin focused gate: 12 tests passed, zero skipped, on Maxis.
- [x] API focused gate: 54 tests passed, zero skipped, on Maxis; 32 use real
  PostgreSQL in the isolated `nessie_menu_loading_20261016` database on Minis.
- [x] API and admin package typechecks passed on Maxis against the verified
  built dependency closure. Each compiler retained its existing 5 GiB cap.
- [x] ESLint over every changed source file passed on Minis.
- [x] Translation lint passed for en-GB, en-US, cs, de, fr, it and es. The UI
  reuses existing translated loading/error/action strings.
- [x] Headless real-app fixture journey passed on Minis at 1280×800 and
  390×844 CSS pixels, device scale factor 2. Browser page-error lists were empty.
- [x] Shared rich/summary selection preserves actual PostgreSQL audience,
  activity order, cursor continuity and unread data. Existing full-reader
  privacy, assistant, title, run-disclosure and grouping cases remain green.
- [x] Real Fastify admission with provider type UOA and a cold directory uses
  one canonical UOA read across admission, directory freshness and a downstream
  entitlement resolver. New requests observe revocation. Wrong actor, effective
  user, org, selected team, subject, epoch and retired scopes are refused.
  Writes, upgrades and unflagged GETs receive no reusable request scope.
- [x] The summary service performs two aggregate SQL reads (activity and
  unread), compared with five aggregate/content reads for the rich browser.
  Shared selection, authorisation and metadata-reference ORM reads are additional;
  this is not a claim of two total database queries.
- [x] A 990-thread fixture was profiled with five paired rich/summary reads
  and deterministic continuation assertions. See [measurements](measurements.json).
- [ ] Saved summary restoration before held reload responses: MENU-D owns
  cache policy; this branch intentionally does not edit it.
- [ ] The user's session-specific cache miss remains unreproduced. The earlier
  baseline diagnostic restored existing names while responses were held.
- [ ] Production after-deployment latency has not been measured. The tunneled
  no-IdP timings do not establish a speedup and do not justify a broad SQL rewrite.
- [ ] Lead review, integrated journey and required CI checks remain pending.
  Opus screenshot review is owned by the lead; this report claims no Opus pass.

## Screenshots and assertions

All images come from the real app at `http://127.0.0.1:5865/channels`, with
synthetic HTTP/WebSocket fixtures. Five expanded agents each have twenty
conversations. The initial window contains four recent conversations, including
one ticket and one document group. Rows below the viewport remain reachable by
scrolling; network assertions prove all five expanded branches started reads.

| State | Desktop | Phone | Functional assertion |
| --- | --- | --- | --- |
| Cold reads held | [Image](desktop-cold-loading.png) | [Image](phone-cold-loading.png) | Five summary reads pending, no fabricated conversation rows, New conversation available. |
| Error and retry | [Image](desktop-error-retry.png) | [Image](phone-error-retry.png) | Shared error/Retry state after controlled 503; retry restores every branch. |
| Settled window | [Image](desktop-settled.png) | [Image](phone-settled.png) | Recent rows, unread badge, ticket and document folds are usable. |
| Refresh held | [Image](desktop-refresh-held.png) | [Image](phone-refresh-held.png) | Real `conversation.updated` invalidation starts a held read; existing rows and folds remain. |
| More | [Image](desktop-more.png) | [Image](phone-more.png) | Two presses reach row 20 through cursor 15 without leaving the page. |
| Conversation open | [Image](desktop-conversation-open.png) | [Image](phone-conversation-open.png) | Destination heading and message rendered; keyboard focus stays outside inert/hidden layers. |
| Back | [Image](desktop-back-to-menu.png) | [Image](phone-back-to-menu.png) | Browser Back returns to the original menu route and the expanded conversation remains reachable. |

The refresh comparison measures the same row button before and after, with
exact pixel equality after the existing fold/scroll transitions settle. Earlier
harness attempts compared a button with its text span (6px padding) and used
moving nth locators during retries; those harness errors were corrected. A URL
change alone was also insufficient detail evidence, so the final journey waits
for the destination heading and synthetic message before capturing it.

[Browser results](browser-results.json) records the request/cursor assertions.
Its elapsed values include deliberate holding, failures, retries and Vite route
loading; they are not server latency measurements.

## Reproduction and environment

Maxis ran the portable build/test work. Prisma generation preceded the gates.
The normal Turbo dependency graph built prerequisites with concurrency 2 and
reused its shared worktree cache. `DATABASE_URL` was exported and `TZ=UTC`.

```text
pnpm.cmd --filter @nessie/api prisma:generate
pnpm.cmd exec turbo run test:menu-loading --filter=@nessie/runtime --filter=@nessie/team-admin --concurrency=2
pnpm.cmd exec turbo run test:menu-loading --filter=@nessie/api --concurrency=2
pnpm.cmd --filter @nessie/api typecheck
pnpm.cmd --filter @nessie/admin typecheck
```

Direct Maxis→Minis database TCP access was unavailable. The first API attempt
passed 22 injected-boundary tests and failed 32 database cases at connection
initialisation. An owned reverse SSH forward on Maxis loopback port 5866 was
then checked with Prisma `SELECT 1`; the complete 54-test rerun passed. No shared
database schema was changed by MENU-A. The test database was separately migrated.

Minis ran the UI locally, with own-worktree Vite and headless Chromium. Set
`NESSIE_API_PORT=5864`, `NESSIE_ADMIN_PORT=5865` and an absolute
`CHANNEL_MENU_EVIDENCE_DIR`, then run:

```text
pnpm --filter @nessie/admin test:e2e:channel-menu-loading
pnpm lint:translations
```

The server's own HTML was checked for `@vite/client` before the journey and its
process was stopped by the harness. No API server is needed for these UI
fixtures. Updated schemas/config/spreadsheet artifacts came from this branch's
Maxis build. The unchanged client-core artifact was copied only after its source
tree matched the existing baseline checkout. No production bundle or native
application was built for UI verification.
