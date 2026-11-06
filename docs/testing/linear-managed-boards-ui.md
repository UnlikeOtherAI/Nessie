# Managed Linear boards UI

Tracker: [Nessie #1160](https://github.com/UnlikeOtherAI/Nessie/issues/1160).
The [managed-board contract](../evidence/2026-10-08-linear-managed-boards.md)
describes the server and provider boundaries.

## Home and doorways

Board → Settings → Connected sources → the saved Linear source owns setup.
Selecting that source reveals **Linear boards** to its connection owner.
Other readers see the owner requirement without requesting provider discovery.
The board's Configure menu uses the source's original project anchor for sync
and recovery, including when a destination board belongs to another project.
Setup uses the already saved connection; it never asks for another key.

Choose whole-team import or selected active Linear projects. Each active route,
General and All chooses a Nessie project and a separate new or eligible existing
board. All is a readable projection; General is the home for whole-team issues
without an active route. Selected import excludes issues outside its selection.
Native default boards cannot be selected for adoption. The server remains the
authority for destination entitlement, native-ticket conflicts and route races.

Returning setup restores the actual destination projects and custom names from
the owner-only `boards` metadata. Existing inactive routes remain visible and
retained; setup creates no new route for planned, completed or archived projects.
Columns and state bindings remain automatic. Managed sources offer no manual
state mapping, and their board Columns tab explains provider ownership.

## Moves

The board, keyboard coordinate finder, final drop admission and ticket Column
picker use the shared exact-state eligibility rule. A foreign workflow, retired
state or ambiguous binding is not a destination. During a drag those columns
are dimmed, describe why they are unavailable and lose their drop target.
Keyboard movement skips them; the picker disables their options. Native status
Cancel/Restore actions are hidden on managed tickets so the exact Column field
owns workflow changes. Native ticket creation chooses only regular boards.

## Focused checks

Run the unit gate through Turbo with `DATABASE_URL` exported as required by the
testing standard, although this admin gate performs no database reads:

```sh
pnpm exec turbo run test:linear-managed --filter=@nessie/admin --concurrency=1
pnpm exec turbo run typecheck --filter=@nessie/admin --concurrency=1
pnpm --filter @nessie/admin lint
```

Run the browser journey locally and headless with this worktree's fixed,
unoccupied `NESSIE_API_PORT` and `NESSIE_ADMIN_PORT`. Set `CHROMIUM_PATH` to an
installed Chromium executable when needed:

```sh
pnpm --filter @nessie/admin test:e2e:linear-managed
```

The journey starts its own source Vite server and verifies `@vite/client`.
HTTP fixtures exercise the real router, React components and query facades.
They cover first setup and corrected-save retry at 1024 and 390 px, active
selection, connection reuse, returning cross-project All/custom names, retained
inactive routes, non-owner, loading and failed discovery with recovery, pointer
refusal, exact keyboard movement, managed Columns and the phone move picker.
Unknown HTTP requests and browser exceptions fail the journey.

Screenshots are written under `tmp/linear-managed-ui/`. Copy them outside the
worktree before removing it. On 2026-10-13, Windows Maxis ran the 14-test unit
gate with zero skips and the headless Chromium journey on ports 5484/5485.
The setup views fit 1024 × 954 and 390 × 844; move/Columns desktop proof uses
1280 × 954. The journey makes no real provider calls and does not establish
production configuration, live routing grants or a private CTO work run.

The focused database placement gate is
`DATABASE_URL=… pnpm exec turbo run test:linear-placement --filter=@nessie/team-admin --concurrency=1`.
It includes managed moves and the SQL ownership regression: explicit project team
ownership wins; legacy fallback matches `projectOwningTeamId`, selecting the first
non-system team by creation time/id. Multiple anchored teams must not raise scalar
subquery errors or admit a foreign team's All board. Apply the additive canonical
team trigger migration before running it against an existing isolated database.
