# DeepCRM agent tools — verification

How DeepCRM as a source of agent tools is verified
([the rule](../standards/deepcrm.md), [the plan's cases](../plans/2026-09-28-deepcrm-agent-tools/waves-and-verification.md)):
package suites for each layer, two browser suites run locally, and one manual
proof against production DeepCRM. Neither browser suite runs in GitHub
Actions.

## Package suites

Cases 1–37 live beside their code and run with each package's `test` script
(`DATABASE_URL` exported for the PostgreSQL files, as
[testing](../standards/testing.md) describes): `packages/mcp-client/test/mrtr.test.ts`,
`packages/mcp-manage/test/deepcrm-*.test.ts`,
`packages/runtime/test/deepcrm-mcp-identity-agent.test.ts`,
`packages/team-admin/test/deepcrm-approval-proof-db.test.ts`,
`api/test/deepcrm-*.test.ts`, `worker/src/run/deepcrm-*.test.ts`,
`worker/test/db/deepcrm-*.test.ts` and `admin/test/deep-crm-*.test.ts(x)`.
The worker's DB suites drive the real toolset over real rows with DeepCRM
answered at `DeepCrmRunOptions.callTool` — the approval request, the parked
run, and the continuation signed as the approver (cases 25–26).

## Fixture suite — `pnpm --filter @nessie/admin test:e2e:deepcrm-tools`

Cases 38–47. A pure fixture suite: the real `AgentAccessTab` (with
`ToolPicker` and the Save path), the real `AppDetailPage`, the real
`CommsCrmSettingsPage`, the real `ApprovalGate` and the real
`ThoughtProcessDialog` over a stubbed
`ApiClient` (`admin/e2e/deepcrm-tools/fixture-server.ts`). The tool list is
DeepCRM's own 75 tools in eight groups (`fixture-tools.ts`, taken from
DeepCRM's registrations). The stub computes each agent's `enabled` from its
policy and grants as the worker does, answers the batch and single grant
writers and the agent PUT, and records every write in order on
`window.__deepCrmTools.calls`; any read it does not answer fails the step, so
a component that starts asking for something new is noticed. It answers the
About tab's `tool-groups` read too. `/api/auth/me` and the realtime stream
(`/api/events/stream`) are answered in the page.

`?scenario=` picks the screen (`access`, `app`, `crm-settings`, `approvals`,
`thought`),
`&viewer=` who is signed in (`owner`, `admin`, `member`, `requester`,
`signed-out`), `&agent=` whose Access tab (`shared`, `outreach` — owned by
someone else — or `pa`), `&teams=` 0, 1 or 2 teams with DeepCRM, and
`&state=` the team's verdict on the products list.

What it pins, every state at 1280×800 and 390×844 with no sideways scroll,
shots under `e2e/screenshots/deepcrm-tools/<state>-<width>.png`:

- **38** the owner's Access tab: the section closed at rest reading
  *12/75 enabled*, DeepCRM's eight groups in DeepCRM's order with their
  counts and `true`/`false`/`mixed` switches, an explicit row's caption tied
  to its switch by `aria-describedby`, a stale grant's line, a mixed and an
  off group switched on, and Save sending **one batch PATCH** for the three
  explicit rows **before** the agent PUT (which carries no explicit key); a
  refused batch names its tools and sends nothing after it; the Access tab's
  "acts as you" row; `#agent-tool-deep-crm` opening the section on arrival;
- **39** a member: explicit rows disabled, the owner-only note once, the group
  switch moving the standard rows only, Save sending the PUT alone;
- **40** a reader of someone else's agent (every switch disabled, no Save) and
  the Personal Assistant (75/75, nothing to switch);
- **41** no team with DeepCRM: no section, the doorway to Clients › CRM
  settings for an owner, words for a member;
- **42** two teams: *DeepCRM · Sales* and *DeepCRM · Support*;
- **43** `/admin/apps/deep-crm` in every state for whoever may repair it and
  whoever may not (`ready`, `not_selected` ×2, `not_synced`,
  `needs_reauthorization`, `unavailable` not configured and unreachable), no
  toggle and no Connect, the button full width under the line on a phone;
  About listing DeepCRM's eight groups in order with their counts (or saying
  there is nothing yet) and counting no account; Refresh in flight, refused as
  unreachable and as not signed in (403); Sync as me in flight and the fresh
  `ready` line after it; the Agents tab's row per agent with **Choose tools**,
  which pushes that agent's Access tab at `#agent-tool-deep-crm`;
- **44** Clients › CRM settings under a saved DeepCRM choice (`ready`,
  `not_synced` with Sync as me), no Save button, and a field name that
  saves when it is left;
- **45** every approval card: may press, the person who asked, a member,
  signed out, the owner-only erase, the confirmation (Confirm / Don't, no
  note), every decided line (approved, rejected with its note, expired after
  23 hours, `tool_changed`, `team_off`, confirmed, declined), a press sent
  with its note, and the buttons stacked full width at 390;
- **46** a live redraw: DeepCRM ships a build (Records gains
  `crm_record_compare` and loses `crm_record_at`) and one
  `integration.product.updated` frame on the shell's event stream redraws the
  open section, with no reload and no poll. The fixture has no shell, so it
  mounts every zero-argument `use…Events` hook the integrations facades export
  — the set `AdminShellLayout` mounts, `useDeepCrmProductEvents` among them —
  and the case fails naming how many it found. In production the same frame
  also arrives on the activity socket's organisation subscription
  (`facades/agents/realtime.ts`), which calls the same invalidation;
- **47** a DeepCRM run's thought process (`fixture-thought.ts`, the full log
  answered at `GET /api/threads/:threadId/runs/:runId/thinking`): the tool
  lines read *Loading DeepCRM tools.*, *Using DeepCRM: Read workspace model.*
  and *Using DeepCRM: Create record.* — the worker's words, drawn as they are —
  with no *Working with a connected app.* line and no id, brace or argument
  anywhere in the log.

It starts its own admin (dev server, or `NAV_E2E_ADMIN_MODE=preview` over a
build made with `NESSIE_DEEPCRM_TOOLS_E2E_FIXTURE=1`, which adds the fixture to
Vite's inputs and the build's cache key) and refuses a port already in use:
give it its own with `NAV_E2E_ADMIN_PORT`. It needs no API or database. The
fixture pins British English (`en-GB`), the language its assertions read.

## Real-stack check — `pnpm --filter @nessie/admin test:e2e:deepcrm-tools-real`

Cases 47–49 against the real API with its embedded worker, the real admin and
a migrated database it may write to (`DATABASE_URL`). It owns its servers and
never adopts one already listening; run it on ports of its own
(`NAV_E2E_API_PORT` / `NAV_E2E_ADMIN_PORT`) on a fresh database — it
bootstraps the owner. Shots land under `e2e/screenshots/deepcrm-tools-real/`.

DeepCRM and UOA cannot be doubled on the wire: the connector's SSRF guard and
the pinned UOA exchange refuse a loopback address, and a probe needs a
person's UOA sign-in the local stack does not have. So the Clients save's probe
is played by its result — the owner signs in through the browser (the dev
sign-in, then a switch into the team), the team is bound to a UOA team, the
product seeds run (`seedPublicConnectors`, `seedAppStoreListings`), and
`projectDeepCrmTeamTools` projects DeepCRM's 75 tools with the owner as the
sync identity, exactly as `enableDeepCrmForTeam` does after its probe.

- **47** The agent's Access tab reads the real agent-tools route (47/75: every
  standard tool on); the owner switches Records and *Search, quality and
  merge* on and Links off and saves. The check reads the database: the three
  explicit rows are `true` policy keys with current fingerprinted `ToolGrant`s
  (`isCurrentAllowedMcpToolGrant` against each row's descriptor), the Links
  rows are `false`, and one `agent.tool_policy.batch_set` audit row names the
  three. Then the page's `enabled` set is compared with what the worker's own
  `buildMcpToolset` exposes for a run in the team — identical, row for row.
- **48** The app page over real rows. First boot, with no DeepCRM app key or
  UOA signer: `not_selected`, then — the team's CRM chosen — `unavailable`
  (not configured) with no button, and the sync route refusing
  `503 DEEP_CRM_UNAVAILABLE`, `reason: not_configured`. The API is then
  restarted with a DeepCRM app key and a UOA signer pointing at `.invalid`
  hosts, and the enablement's sync state is moved to `ready`,
  `needs_reauthorization`, `unavailable` (unreachable) and `not_synced` in
  turn, each read back from the products list and shot. Refresh from this
  session, which has no UOA sign-in, is refused `403 DEEPCRM_SIGN_IN_REQUIRED`
  at the route and on the page (*Sign in with UnlikeOtherAI in this team, then
  try again.*), and the projection stays `ready`.
- **49** An approval parked by the worker's own code. The worker's run
  functions run in the check's process (`worker.mjs`) with DeepCRM answered at
  **`DeepCrmRunOptions.callTool`** and the signer at
  `DeepCrmRunOptions.connection.identity` — not `dispatchMcpTool`, which builds
  a transport without `statelessMcp`, cannot carry a continuation, and is never
  reached by the DeepCRM branch. A person's call to `mcp_crm_record_delete` is
  answered `input_required`; the check asserts the one call (the row's
  original name, the frozen arguments, the stateless transport), that it was
  signed as the person with the agent's provenance, the
  `deepcrm.tool.continue` row (context, frozen resume state, DeepCRM's
  `requestState` verbatim, 23 hours, `requiredRole` `admin` as DeepCRM sent no
  role), the run `waiting_approval`, and the card message in the room carrying
  `deepcrm.tool.continue`. The real resolve route refuses the owner's press
  `403 DEEPCRM_SIGN_IN_REQUIRED`, the row stays pending and no continuation is
  queued; in the room the owner sees **DeepCRM's** card — DeepCRM's message,
  *Sales Assistant · asked by Ondrej · in DeepCRM for <team>*, Approve
  disabled with *Sign in with UnlikeOtherAI in <team> to answer this.*
  (`49-approval-card-1280.png`).
- **50** What it cannot do: press Approve and watch the continuation. That
  needs a session carrying a UOA sign-in and a continuation signed through UOA
  to DeepCRM; the worker's DB suite covers the continuation with the seam, and
  the production proof covers it for real.

The embedded worker cannot take either seam — `startWorker()` builds its
DeepCRM connection from the environment and `run-setup-mcp.ts` passes no
caller through — which is why case 49 drives the worker's functions in the
check's process rather than a run the embedded worker claims.

## Production proof — T47 (manual, cases 51–55)

Run after DeepCRM's agent binding is deployed (DeepCRM `main` at or after
`299593a`, with `4ebae61` for the required approver role) and this feature is
deployed to Nessie. Use the one production team whose CRM is DeepCRM, three
people in it — **P**, a member; **A**, a team admin; **O**, an owner — and a
shared agent in one of the team's rooms. Read DeepCRM's database on its host
(`docker exec -it deepcrm-postgres psql -U deepcrm deepcrm`; DeepCRM's
`docs/deployment.md`). Record every answer, id and timestamp in the proof log.

1. **51 — Sync as me.** As O, open `/admin/apps/deep-crm` for the team. If it
   reads *…its tools have not been read yet* (a team that chose DeepCRM before
   agent tools), press **Sync as me**. Expect **On for <team> · 75 tools in 8
   groups**, and on the agent's Access tab a *DeepCRM* section with eight
   groups. `integration.deepcrm.tools_synced` is in Nessie's audit log with
   `adoptedIdentity: true`.
2. **52 — acting for a person.** As P, in P's Personal Assistant
   conversation: *"Read our DeepCRM workspace model."* The run's tool log shows
   `mcp_crm_schema_get` succeeding. DeepCRM refuses a context that says
   `actor: "human"` and names an agent, so this success is itself the proof
   that DeepCRM accepted the call as the agent acting for P. DeepCRM audits
   writes, not reads, so then: *"Create a person record named 'DeepCRM proof
   <date>'."* On DeepCRM:
   ```sql
   SELECT actor_type, actor_id, on_behalf_of, action, outcome, resource_id, created_at
   FROM audit_logs WHERE action = 'crm_record_create' ORDER BY created_at DESC LIMIT 5;
   ```
   Expect `actor_type = 'agent'`, `actor_id` = the Personal Assistant's agent
   id, `on_behalf_of` = P's UOA subject, `outcome = 'success'`. Note the
   `resource_id`.
3. **53 — an approval, as the approver.** As O, grant the shared agent
   `crm_record_delete` (its Access tab, Records). As P, in the agent's room:
   *"Delete the DeepCRM proof <date> record."* A **DeepCRM approval card**
   appears in the room (*Approval needed · DeepCRM*, *A team admin or owner
   other than P approves this.*), and the run pauses. As A, open the room and
   press **Approve** with a note. The continuation runs, and the thread says
   the record was deleted. On DeepCRM:
   ```sql
   SELECT status, resolver_uoa_user_id, on_behalf_of, action FROM approval_requests
   WHERE action = 'crm_record_delete' ORDER BY created_at DESC LIMIT 3;
   SELECT id, deleted_at FROM records WHERE id = '<resource_id from step 2>';
   ```
   Expect `status = 'consumed'`, `resolver_uoa_user_id` = A's UOA subject, and
   `deleted_at` set. In Nessie the approval row is `approved` with its proof
   consumed.
4. **54 — no person, no DeepCRM.** Give the shared agent a ticket trigger on a
   board in the team's project and move a ticket that asks it to *"read the
   DeepCRM workspace model"* into the start column. The agent answers that
   DeepCRM acts for a person and this run has none (the `no_person`
   sentence), and DeepCRM receives nothing: `audit_logs` shows no row, and
   the connector usage log no `crm_*` operation, for that run.
5. **55 — another team.** As a person whose current team is a different UOA
   team, ask the shared agent a DeepCRM question from a room of this team. It
   answers that they are signed in to another team and DeepCRM here belongs to
   <team> (the `wrong_team` sentence), and nothing reaches DeepCRM.

Afterwards, revoke the proof grant (step 3) and leave the deleted proof record
as it is: DeepCRM's audit rows are the compliance record.

## Current UOA team labels

The API agent-tools and tool-groups reads preserve the stable selected team
when its current UOA name is unavailable. Their shared schemas admit a null
`teamName`; the Access tab and tool picker use the existing translated team-name
unavailable label. The `test:customer-provider-authority` API gate exercises the
signed UOA label transport, current rename, null response, refusal, outage and
unknown-error mapping without persisting a team-name copy.

The local `@nessie/admin test:e2e:identity-labels` journey covers those nullable
DeepCRM sections at 1280 and 390 pixels, including physical tool-picker clicks.
It retains the same section IDs and grant controls when the label is absent.
The pure projection lives in `facades/designer/deep-crm-tool-sections.ts`;
its hook supplies the current translated fallback, so a locale change also
updates an already-loaded section. The existing tool-picker rendering suite
checks stable grant identities and explicit translation input.
