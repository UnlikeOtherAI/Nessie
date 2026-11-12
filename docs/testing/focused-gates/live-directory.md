# Live directory verification

[Focused gates index](../focused-gates.md).

## Live directory rows

Channels/Documents cache restoration and recovery use admin
`test:channel-doc-cache` (unit), `test:ui:channel-doc-cache` (local component
rendering), and local headless `test:e2e:channel-doc-cache`. The first two run
through Turbo with `--filter=@nessie/admin`. The browser fixture runs on the
assigned worktree ports and exercises 1280/390 px plus iOS/Android bridge touch
refresh. No database, native build or production access is needed for this
client-only gate. See [Documents menu loading](../document-menu-loading.md) and
[screenshot evidence](../../evidence/channel-doc-cache/README.md). UI tasks never
run in CI.

`test:live-directory` through Turbo on `@nessie/admin` and `@nessie/api`, with
`DATABASE_URL` exported, covers one-row agent cache replacement, entitlement
refusal, late results after a team switch, coalesced subscribers, edits during
an in-flight read, and team-scoped post-commit rename publication. It also checks
targeted channel and project menu updates; [project archives](../project-archives.md) covers archive and restore. `task-identity-directory.test.ts`
verifies live board/detail/epic labels, preserved assignments and delegated
private-worker identities, and exclusion of profile fields from saved cards. Realtime scope, revocation, single
publication and SSE framing regressions cover the shared delivery boundary,
including JSON key reordering after PostgreSQL storage and channel-only replay with no team audience. Canonical person selectors and HTTP rosters retain their stable UOA subject while reading profile fields only from the live directory. The headless
`@nessie/admin test:e2e:live-directory` journey drives the real admin against
controlled HTTP and activity-WebSocket boundaries at desktop and phone widths;
its evidence directory must live outside the worktree. No native build is needed.

### Documents live directory

`test:live-directory` on API and admin includes knowledge metadata rollback,
PostgreSQL listener and exact entitlement reads, plus cache-row and retired-team
regressions. Project emoji/image projection uses knowledge `test:menu-loading` and API `test:live-directory`; the local headless admin `test:e2e:docs-project-avatars` covers both views at 1280/390 px. Set `DOCS_AVATARS_EVIDENCE_DIR` outside the checkout. The same gate on `@nessie/knowledge`, `@nessie/runtime` and
`@nessie/worker` covers injected spreadsheet human labels and selected-team
mention candidates. Run it through Turbo with a dedicated migrated `DATABASE_URL`.
The API leg also covers private-room invite previews against the current team
roster, retaining the original identity and refusing local-mirror fallback on
an upstream outage.
`@nessie/admin test:e2e:knowledge-live-directory` is a local headless journey
with controlled HTTP and WebSocket boundaries. Set `KNOWLEDGE_LIVE_EVIDENCE_DIR`
outside the checkout. It captures Documents and project Docs rename, addition,
move, deletion, Get Info access loss, standalone document, Latest, Shared and
root-name states at 1280 and 390 px. Each deletion journey starts with its victim
loaded on both revisions; no remount follows the deletion event. For matching base-revision
captures set `KNOWLEDGE_LIVE_BASELINE=1`. This proves rendered cache behavior;
PostgreSQL and real entitlement proof belong to the API leg. Native apps and
production delivery are outside this gate.
`@nessie/admin test:e2e:knowledge-identity` drives the real spreadsheet and project
access readout at 1280 and 390 px with controlled HTTP, activity WebSocket and an
open document SSE stream. Two initial peer frames are followed only by directory
events: person/agent rename, null person name and removed identities must update
both stationary cursor tags and presence tiles. It also covers nullable and
renamed project members in the access readout. Set
`KNOWLEDGE_IDENTITY_EVIDENCE_DIR` outside the checkout; use
`KNOWLEDGE_IDENTITY_BASELINE=1` for base-revision stale states. This is rendered
client proof, not an upstream provider or real producer proof.

The worker gate also covers durable completion-followup mention recovery with explicit local organisation/team membership.

The API live-directory gate also runs the spreadsheet route, sharing, I/O and summary-advisory regressions. Their local-install fixture supplies the same application-owned live person-display resolver and explicit selected-team memberships; private space and page-share grants remain independently tested.

### Clients metadata directory

`test:live-directory` includes `admin/test/clients-directory.test.ts` and
`api/test/clients-directory-db.test.ts`: exact-row cache replacement, insertion,
removal, coalescing, selected-team fences, stage names, transactional rollback
and the exact contact-list/endpoint/mail/stage presenter boundaries. Include
`@nessie/runtime` for the owner/team non-durable replay regression. Export
`DATABASE_URL` and run through Turbo, with the Clients directory migrations applied.
`@nessie/admin test:e2e:clients-directory` drives the real admin shell at 1280
and 390 px against controlled HTTP/WebSocket boundaries. Evidence belongs in
`CLIENTS_DIRECTORY_EVIDENCE_DIR` outside the worktree;
`CLIENTS_DIRECTORY_BASELINE=1` captures the base revision's stale states. It
covers the Clients menu, contact-list title, mailbox listing and header, Channels
list, Add channel catalogue and live mailbox selector, lifecycle dashboard and
Inbox stage chips. It checks metadata hints cause no collection reads.
UOA reference-only webhook authentication/team mapping and exact-person reads
use the API `test:live-directory` gate, including
`uoa-directory-webhook.test.ts` and `uoa-directory-person.test.ts`, with an exported
`DATABASE_URL`. Reviewed profile/hierarchy cleanup uses the separate API
`test:authority-cutover` gate, which verifies digest binding, conflicts, local
account preservation and unchanged product grants. The provider contract and rollout order are in
[UOA directory events](../../standards/uoa-directory-events.md).

`test:refresh-original` on `@nessie/api` runs the refresh-family unit and PostgreSQL
race suites plus the confidential original-proof wire fixtures. Export
`DATABASE_URL` and `TZ=UTC`, then run `pnpm exec turbo run test:refresh-original
--filter=@nessie/api --concurrency=1`. It covers reference/deadline/client/connection
substitution, original revocation during I/O, legacy no-proof refusal to upgrade,
exact ordinary selected scope/version, stable custody IDs and interaction-required
source-family preservation. Provider HTTP is synthetic; no live sign-in is issued.
