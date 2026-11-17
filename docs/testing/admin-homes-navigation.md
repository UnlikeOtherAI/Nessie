# Admin navigation verification

`pnpm lint:navigation-surfaces` includes parser/composition, route-action import
and database-prerequisite checks. Browser journeys use `test:e2e:navigation`
with selected phone, split, cold-link, retained-layer and Knowledge cases;
blocked exit 2 is never a pass. The state contract is
[Knowledge selection](../standards/admin/knowledge-selection.md).

Admin's Agents tabs and Workflows menu use the focused Turbo
`test:admin-homes` gate on `@nessie/admin` with `DATABASE_URL` exported:

```sh
pnpm exec turbo run test:admin-homes --filter=@nessie/admin --concurrency=2
```

The local, headless `pnpm --filter @nessie/admin test:e2e:admin-homes` journey
runs the actual SPA with controlled HTTP at 1280 × 900 and 390 × 900, for owners
and members. It covers shared tabs, permission hiding, unchanged history length,
list scope and store-view reloads, reselecting the current tab, the Workflows
menu entry and desktop designer entry. It needs no database and never runs in CI.
The runner enables the existing Agent Store fixture entry to narrow dependency
scanning; the browser visits the real application routes.

Set `ADMIN_HOMES_EVIDENCE_DIR` outside the checkout. Run
`ADMIN_HOMES_PHASE=before` against the base and `ADMIN_HOMES_PHASE=after` against
the implementation for matching screenshots. Only changed pages are captured:
Agents, Site agents (including a member's refusal), Agent Store and the phone Admin menu. Workflows and its
designer are visited to verify the doorway, without screenshots of their
unchanged content. Reports record the source revision and visited addresses.
`ADMIN_HOMES_DENIED_ONLY=1` captures only the two member refusal views and writes
`denied-report.json`, leaving the main journey report intact.

The local headless `pnpm --filter @nessie/admin test:e2e:super-users` journey
uses the same evidence directory and phase variables for Advanced and Super users
at 1280 and 390 px. It enters from the Admin menu, opens Super users as a
separate item, reloads it, and opens Access rules before returning with browser
Back. It directly opens all eighteen protected list, detail and nested URLs (Safeguarding's two among them) as
an organisation owner, organisation admin and member. Every refused address must
show the shared super-user refusal and make no protected data read. The platform
flag, not an organisation role, owns this boundary. Controlled HTTP supplies
the actual SPA; the journey runs locally and needs no database or native build.
It opens the Danger tab as a UOA team admin and organisation owner/admin, verifies
reload and direct access, and checks that members cannot see or use it, even with
the global super-user flag. The old standalone URL is removed. Selecting Danger
makes no tool-registry read. The existing team-danger browser journey covers
confirmations, cancellation and signed-out archive recovery.

The focused `test:super-users` Turbo gate on API covers protected policy reads
and writes and the admin session-debug issuer, with
owner/admin/member claims, a missing user flag, agent actors, signed-out access
and live revocation. Its Prisma fake supplies only the current super-user flag;
these selected cases do not open Postgres, although `DATABASE_URL` must be
exported for Turbo. Existing archive and debug-handoff tests cover allowed UOA
flows. The personal site-agent sign-in handoff keeps its existing endpoint;
only admin debugging uses `/api/auth/debug-login/admin-issue`.
The database-backed `test:team-archive` gate and the ordinary API suite exercise
original UOA proof custody and archive effects against migrated PostgreSQL.

`pnpm --filter @nessie/admin test:e2e:admin-menu-placement` runs the actual SPA
with controlled HTTP at 1280 × 900 and 390 × 900. It checks Super users directly
below Advanced, its Access rules doorway, reload, Back and live flag revocation.
It checks Danger's computed red text in the tab, dropdown option and selected
dropdown trigger, plus no tool-registry read when Danger reloads. Tool selection
checks cover the initially hidden review action, selecting all displayed app
tools, opening and cancelling the review dialog, approval, disabling, and
retaining the selection and dialog after a failed update.
Set `ADMIN_MENU_EVIDENCE_DIR` outside the checkout; `ADMIN_MENU_PHASE=before`
captures the base revision without assertions for the new behavior, and `after`
runs the full journey and writes matching screenshots and a revision report.
