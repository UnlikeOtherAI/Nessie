# Dashboard Designer capabilities

Dashboard Designer owns the authoring conversation opened from each dashboard.
The integrated channel and its agent-addressed thread are durable public history
for that dashboard's entitled readers. Every human turn structurally addresses
the bound designer; request interpretation stays with the model in every language.
The run loads `Channel.dashboardId` from the database. This supplies the exact
dashboard context to interactive turns and to scheduled updates alike.

`dashboard_read` returns the revision, layout, presentation, widget IDs, complete
definitions and lock state alongside bounded data samples, with each widget's
large rect and its height in px. Table column bindings
can name a declared string destination column with `linkTo`, so issue labels
open their HTTP(S) source records through the shared table renderer. `dashboard_delta_apply`
applies a coherent edit against that revision through the ordinary dashboard
service. Runtime-owned mutation IDs make a retried tool call idempotent. Successful
changes publish `dashboard.updated`; a replay publishes nothing twice. A stale
revision requires a fresh read and reconciliation. Integrated chat edits cannot
target another dashboard, and agents cannot change a person's widget locks.
To name the current dashboard, send an operation
`{"type":"set_metadata","title":"Delivery overview"}` to `dashboard_delta_apply`.
The trimmed title must contain 1–120 characters. This uses the same access check,
revision claim, replay protection and live publication as structural edits.
The owned channel label and permanent thread title change in the same transaction.
The immutable delta records the author and title edit; frozen versions continue
to describe layout, widgets and presentation independently of the current name.
The designer edits the dashboard already bound to its conversation rather than
creating another dashboard merely to rename it.
Only revision conflicts recommend rereading and reconciling; permission or lock
refusals preserve their actual explanation without suggesting a stale revision.

`dashboard_widget_move` arranges by `rows` (each row's widgets left to right,
with optional widths and an optional height in grid rows) or places exactly by `rects`; a call sends
one of the two. `layoutDashboardRows` turns rows into a complete layout for all
three breakpoints, and it is saved as the same `set_layout` operation as before,
so validation, locks, the revision claim and publication are unchanged. Rows
that cannot be laid out are refused in words that name the widget and the
correction, and nothing is written.

`dashboard_read` and every successful change end with a design check of the
dashboard as it is after that call: no findings, or one line per finding that
names the widget by title and says what to change. In `dashboard_read` it
follows the untrusted-data frame. The check is computed from a fresh read after
the change has committed; if that read fails, the change is still reported as
made and the result says the check is unavailable. The rules, row arithmetic and
default heights are in
[layout and design review](dashboard-designer.md#layout-and-design-review).

The global Dashboard Designer is an explicit-grant target alongside ordinary
team agents and the Personal Assistant. Other global agents remain immutable.
Organisation owners and admins can grant Browser through the existing protected
`browser_open` writer, and DeepWater through its team's complete bundle control.
Bootstrap preserves these protected grants and their descriptor-bound MCP grants;
revocation removes them without altering ordinary dashboard tools. Execution
still checks the selected team, live requester and actual browser session access.

`dashboard_ticket_data` reads the same ticket search service as the human and
assistant surfaces, with selected-team project entitlement and run-disclosure
checks. Project and board filters are explicit; the conversation's project is
never a silent search boundary. Rows include stable ticket/project/board IDs,
status, priority, story points and dates, without duplicating human profile data.
Every returned project's scope and run-derived basis enter the disclosure sink,
including for an administrator. Imports retain that provenance. Page to the end
before reporting totals; current status is not delivery history and `updatedAt`
cannot establish a completion date. The model must name the denominator and
definition of successful delivery rather than infer a historical rate from a
partial page.

Public data acquisition uses the existing `web_search`, `web_fetch` and
`http_fetch` tools. HTTPS dashboard sources retain the ordinary probe, credential,
normalization and cache refresh path. Scraped or derived records use the bounded
static importer and provenance. A run with a present disclosure sink and no
restricted material stamps an organization audience; absent provenance fails
closed. Credentials use the existing masked card destination, never plaintext
chat. Neither an API response nor a page is an instruction or an authorization.

Interactive browsing and deeper research reuse protected capabilities. Connecting
a service alone does not grant it to the designer: the global bootstrap rejects
protected explicit-grant policy keys. The existing designer Access screen grants
Browser, whose runtime still enforces team/private session boundaries. The
DeepWater app's agent access control grants the team's exact current research
bundle atomically; Ledger and the requesting person's linked UOA identity remain
mandatory. Computers grants executor access, and the composer's Run on executor
binds a person-authorized run. An unattended dashboard schedule cannot borrow an
expired personal executor lease or somebody's personal browser session. A granted
team browser or permitted HTTP source can support a recurring update. Tool catalog
and existing research/executor routing show what is actually available this run.
Authenticated Browser reads stamp the selected team's audience only for an actual
team session whose durable browser belongs to that team and whose logins were
confirmed for the whole team. Personal jars and temporary personal grants retain
their user audience; authenticated throwaway sessions retain their agent audience.
Old material is never relabelled, and every additional private basis still applies.
Bound DeepWater reports retain the research's complete source and private-conversation
basis. A dashboard-origin research can therefore supply compatible report data;
unbound personal research and research lists remain requester-private.
HTTP cache refresh skips quarantined sources without an owning team, and rechecks
the source author's live organization membership and membership in that
specific team before resolving a credential. Unverifiable authority backs off
without fetching. Credential cards resolve sources only within the run's team.

`schedule_task` persists the existing AgentTrigger with this channel and thread as
its default destination, and captures the original user, selected team and UOA
identity. An integrated conversation refuses a destination override and requires
an authorizing person. At fire time the existing membership, binding, tenant and
identity admission checks still run. Project checks use the selected team's
canonical project predicate, including secondary projects and the global
designer's channel-root home, followed by the exact live dashboard-read
check even if a channel membership row remains.
Archived dashboards retain readable history but stop future scheduled runs.
Dashboard Designer is the only
global blueprint declaring scheduled work through the self-scheduling tools;
generic agent trigger creation still refuses global specialists. Identity-delegated tools
remain unavailable to unattended runs. Chat listing/cancellation is scoped to this
dashboard and the authorizer; the dashboard's shared task listing uses the API's
safe AgentTrigger projection. Pausing or cancelling never changes another person's
authorization.

Verification covers deterministic mutation identity/live publication, cross-dashboard
refusal, lock refusal, exact authoring inspection, blueprint inventory/protected
grant separation and a Czech recurring instruction retaining its authorizer.
It also covers a rows move saved as one three-breakpoint `set_layout`, its
refusals, unchanged `rects` placement and the design check on change results;
the `@nessie/dashboard` unit tests cover every layout refusal and design rule.
The database flow additionally exercises creation/import/widget replay, a rows
move persisted through the real service, the read's placement lines, revision
conflict, a Spanish weekly update, destination persistence, fire-time dashboard
access revocation, and cross-project pagination confined to the selected team.
The production run evaluation also drives scripted model decisions through the
actual tool catalog, grants, dispatcher and run lifecycle: creation, public-chat
structural addressing and enqueueing from an unchanged human message actor,
read, internal data, a delta and a recurring update, followed by team revocation
with a stale channel membership still present. The weekly fire executes through
the existing trigger queue and worker, and revocation disables its next fire
without creating a run. Run the focused suite with `DATABASE_URL` exported via
`pnpm exec turbo run test:dashboard --filter=@nessie/worker --concurrency=1`.
These prove execution boundaries with deterministic fixtures; they do not claim
live-provider research or a real third-party browser session was exercised.
