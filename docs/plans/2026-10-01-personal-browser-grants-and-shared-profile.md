# Personal browser grants, shared login state and agent tabs

Date: 2026-10-01. Status: Astra-reviewed design; independent implementation
prerequisites are verified and pushed. The personal-profile/broker cutover
awaits the green integrated authority foundation and is not implemented.

Astra approved the revised design after review of source authorization,
per-run/broker authority, target control, member permission reachability and
drain-and-switch migration. This is design approval, not live provider proof
or implementation verification. Scope decisions, the integrated authority
foundation and the acceptance evidence below remain implementation gates.

## Requested outcome

When a person grants an agent browser use, that agent can browse from its
private conversation, manage its own tabs, and use the person's saved website
logins alongside their other authorized agents. Browser availability must not
depend on the agent being the Personal Assistant. Existing granted authority
must be sufficient for ordinary browsing; the system must not repeatedly ask
for the same permission or mistake unloaded tools for missing credentials.

The browser profile belongs to the human, and the tabs belong to the agent's
authorized work. A team-visible agent does not turn a personal cookie jar into
team property. UOA remains the human and membership authority; store stable
references and product-specific grants, never duplicate identity/profile data.

Two preference questions were presented to the requester: whether login reuse
extends across Teams/organisations, and whether local Chrome/Safari imports are
required. Until answered, this plan scopes reuse to authorized agents in one
original UOA organisation/Team and to Nessie's cloud-browser login state.
Local browser import is a separate release requirement if requested; it is
not silently equated with cloud login sharing. These assumptions require no
implementation or credential migration before the scope is settled.

The requester subsequently authorized implementation and distributed Luna
testing. Implementation uses the stated current-Team/cloud scope; no existing
credential or context migration has been authorized across Team boundaries.

## Implementation evidence

The integration branch starts from main `20bcdf3da`. Independent prerequisites
are being built while the pending Team-isolation/Remember authority foundation
finishes its tests. The authority-dependent schema/admission cutover must start
from that green integrated foundation, as required below.

`createBrowserPageClient` binds the closed page action/observation grammar to
one explicitly attached flat CDP session. It does not consult the legacy mutable
selected page, expose sibling-target enumeration, read cookies, evaluate script
or close the engine. It is a routing primitive, not a grant or a broker fencing
proof. Existing consumers continue using their current sessions until the
profile/lease/broker admission path is integrated. Focused tests cover concurrent
target routing, changing legacy selection and refusal before transport.

The integrated prerequisite tests on macOS passed 1,911 worker unit assertions
with a dedicated migrated database and zero skips, and 104 Browser Cloud
assertions with the live provider case explicitly enabled, also with zero
skips. The latter confirms shared synthetic cookies, distinct page/frame
routing, popup opener lineage, context persistence and the successful run's
provider cleanup; see [provider proof](../testing/personal-browser-provider-proof.md)
for limits and an earlier unconfirmed temporary Context. These results do not
prove profile grants, durable group ownership, broker fencing or the completed
private-agent product flow. The Linux whole-repository baseline at main
`20bcdf3da` completed successfully with the official isolated runner. The
integrated Linux run at `c9f52fe26` also completed: 12,923 test cases, 12,910
passes, zero failures and 13 explicit prerequisite skips. Its worker database
leg passed all 607 cases with zero skips. The skips comprise five pristine
API database cases, the opt-in live provider case and seven platform/runtime
executor cases. The Linux root-owned artifact case subsequently passed with
zero skips in a disposable root container: the checkout was mounted read-only,
networking disabled and the host system directories left untouched.
Subsequent integration changes through `7dd25e9ab` affect only the UI harness
and evidence documentation, not that run's production code.

After the final prerequisite source changes at `8a07ef5b1`, repository lint
passed all 44 Turbo tasks and its root gates on macOS. The root typecheck
passed all 42 Turbo tasks plus the prepared CLI check. The root build passed
all 41 Turbo tasks plus its lint, Prisma and prepared CLI gates. The isolated test-runner regression suite passed 13 tests with zero
skips on macOS, Windows and Linux, including the actual host package-script
invocation. The five API cases guarded by pristine database prerequisites
also passed separately through the official runner on four newly isolated
databases: 11 assertions, zero failures and zero skips.

The headless desktop and 390-pixel phone browser-cloud evaluation passed on
a freshly migrated database. It verifies durable conversation/grant records,
the live grant event and mounted-page refresh, the visible Browser doorway
and navigation, mediated control and observation. The phone locator now uses
the current navigation layer and action identity because compact controls have
descriptive labels and outgoing phone layers remain mounted during transitions.
The browser session/canvas transport is mocked in this evaluation; it does not
prove shared profile state, the future broker or live private-agent execution.
A subsequent fresh-database rerun also verified that a pre-existing unrelated
evidence file survives while all five screenshots are written to a unique
run subdirectory.

Windows executor testing found and corrected a host-path injection defect: the
workspace-folder probe now chooses POSIX or Win32 path operations from its
injected platform. The corrected full Windows executor suite passed 564 cases
with zero failures and 98 explicit prerequisite/platform skips; its available
native-helper lane then passed 102 cases with zero failures and two unrelated
guards. Both `.cmd` shim tests, PowerShell and standby shutdown, and the actual
Job Object descendant check executed successfully. Rust tests passed 18/18.
The existing installed Windows runtime separately passed 19 focused cases
with zero failures and two POSIX/root-only skips: real VM-artifact provenance,
guest configuration/runtime/session, packaged CLI and folder ACL checks.
The corrected folder probe also passed all four simulated-platform cases on
macOS, and its XDG case passed on Linux through the built Turbo graph. This
does not establish a new installed release of this branch, and platform guards
are not counted as successful assertions.

Astra's prerequisite code review found the artifact-directory deletion issue
and the touched pre-existing oversized authorization test. The harness now
preserves the parent directory, and the authorization test is split into four
cohesive suites plus shared fixture/assertion modules, all below 500 lines.
Canonical AST comparison verified that all 27 declared test call bodies and
32 shared declarations were preserved; the two loop declarations expand the
suite to 30 cases. The official worker-unit leg then passed all 1,911 cases
with zero failures or skips against a fresh isolated migrated database.

These checks cover the integration prerequisites; they do not certify the
pending authority foundation or the unimplemented profile/broker cutover.
The foundation remains unmerged: its latest verification found a workflow
retry source/actor mismatch, with additional smoke verification pending. New
personal grants, shared engines, durable tab groups and the private-browser
admission change remain gated on that foundation's verified integration.

## Verified current facts

These are source-level findings at main `7ae26a636`, plus inspection of pending
Remember PR #1052 at `0e56860b9` and Team isolation at `b3da2a84e`. They are not
claims that a live Browserbase account or production conversation was tested.

| Fact | Evidence and consequence |
| --- | --- |
| Browser credentials and agent grants are separate. | `packages/runtime/src/builtin-browser-tools.ts` marks all six cloud verbs explicit; connecting an account does not grant them. Keep that boundary. |
| The six verbs are Open, Observe, Act, Close, Download and Request sign-in. | The same definition exposes them individually. A five-verb grant can browse but cannot request human sign-in. A complete browser-use action should grant the coherent bundle, while retaining deliberate advanced restrictions. |
| Unloaded and absent operations are conflated in one dispatch path. | `worker/src/run/execute/catalog-dispatch.ts` returns "Operation is not active" in `prepareTool` before authorization or credential checks. The other path distinguishes absence from loading. |
| Discovery guidance is already improved. | Merged PR #1059 changes the shared catalogue gateway to wait for successful loading, retry an available inactive operation once, and report evidenced blockers. No execution-order change is needed. |
| Private conversation context still blocks browser use for ordinary shared agents. | `private-conversation-write-gate.ts` includes Open and Act in unscoped sinks whenever private conversation sources were consumed. It keys on `agentKind === 'shared'`, including ordinary private agents, not just team-visible ones. |
| The generic denial precedes browser-specific approval and dispatch. | `tool-authorization.ts` refuses before the browser execution path can validate a personal browser grant. A login card alone cannot remove this veto. |
| Saved profiles are per agent, connection and principal. | `AgentBrowser` in `api/prisma/schema.prisma` and `ensureAgentBrowser` in `packages/browser-cloud/src/agent-browser.ts` bind a Browserbase context to an agent. Different agents do not share login state. |
| Opening a browser defaults to no saved login state. | The Open definition defaults to `ephemeral`; `browser-tools.ts` uses a durable profile only for `mode === 'mine'`. A working public Google page does not establish that the agent opened a saved signed-in profile. |
| An ordinary team agent deliberately gets a shared unsigned jar. | `principalForBrowser` returns null for ordinary team agents even when a requester is known. Human-login jars without a principal are quarantined in `agent-browser-access.ts`; removing the quarantine would expose personal sessions to other people. |
| Temporary sign-in does not populate the saved profile. | `personal-access-grant.ts` admits a selected-origin, expiring, no-context session; `private-browser-home.ts` allows only exact private homes and refuses ordinary team-agent DMs. Activation requires a personal Browserbase connection. Cookies are not copied back. |
| Saved tabs and human tab switching already exist. | `agent-browser-tabs.ts` captures/restores at most twelve tabs. `browser-cloud-canvas.ts` lists targets and `browser-cloud-live-session.ts` switches them for the mediated viewer. Reuse these surfaces and services. |
| Agents have no explicit tab-management grammar. | `builtin-browser-tools.ts`, `packages/schemas/src/executor.ts` and `browser-actions.ts` expose page navigation/click/type/press/scroll, but no tab list/create/select/close operation. Popups and restored tabs do not establish complete tab management. |
| One logical browser presently has one live run/session. | `session-admission.ts`, the blocking-session indexes, `session-pool.ts` and `cdp-client.ts` assume one run/browser session and a mutable active page attachment. These assumptions must change before sharing an engine among agent tab groups. |
| Personal observations already have a disclosure scope. | `browser-tool-access.ts` records the principal's user scope; viewers, screenshots, downloads and result publication must retain that scope after profiles are shared. |
| There is no automatic local-cookie synchronization. | `cookie-import.ts` imports selected cookies into one private per-agent profile. The September private-browser plan records unverified Chrome release registration and an absent Windows bridge; Safari is unimplemented. Source/package artifacts do not prove an installed importer. |
| Pending work does not fix these semantics. | #1052 and the Team isolation branch retain the same browser/private-conversation gate. Their original-source, provider-reference and teardown changes are dependencies to preserve, not a replacement for this design. |

## Provider constraint and chosen architecture

[Browserbase Contexts](https://docs.browserbase.com/platform/browser/core-features/contexts)
retain cookies and other site storage between sessions. Persistent changes are
saved when a session closes, and the documentation says to wait briefly before
reusing the saved context. It advises against simultaneous sessions sharing one
context because sites may force logout. Reusing a context ID is therefore not
continuous live cookie synchronization between separate browser processes.

Use one managed live browser engine for each authorized personal profile realm,
with separate agent-owned tab groups in that engine. Tabs in the same Chromium
browser context naturally share cookie state. Each agent's existing Browser
panel presents only its own group. This is a proposed provider-backed design,
not a verified concurrency claim; prove it before completing the refactor.
Initially serialize browser commands through one broker. Parallel CDP effects
are unnecessary for independent tabs and immediate shared login state.
Isolation here means mediated tools, targets, frames and viewers. Website
storage is intentionally shared: cookie changes, logout, localStorage and
service workers can affect sibling tabs. Do not promise a website-storage
sandbox between agents sharing the same authorized human profile.

Do not create multiple `persist: true` sessions racing to overwrite one profile,
copy cookie payloads through an LLM, or build an eventual cookie-copy mechanism
as a substitute for shared live state. If the provider cannot support the
needed tab isolation and recovery, revisit the architecture with evidence.

## Implementation sequence

The worker's model-call dispatch paths report an absent operation separately
from a known but unloaded operation. Unloaded-operation guidance names the exact
`tool_catalog` load call, requires waiting for its successful result before a
later retry, and preserves prepared-batch order. Both diagnostics are
correctable model results; neither runs authorization or execution for a call
that has not passed catalogue admission. The current result contract has no
general diagnostic-code field, so the distinction is carried in bounded result
text rather than overloading `failureKind`, which is reserved for invalid
arguments.

### 1. Settle scope and prove the shared-engine primitive

Rebase implementation onto the green integrated Team isolation/Remember
foundation. Preserve its original human source, claim, Team, provider-handle,
revocation and mechanical teardown contracts. This plan adds no legacy-source
backfill, current-session substitution or maintenance authority bypass.

With a dedicated authorized Browserbase test account and a controlled website,
prove two tab groups in one engine: A sets a synthetic login cookie; B sees the
authenticated state without export/import; tab-specific CDP requests and frames
reach the intended target; close/reopen restores login state and owned tabs.
Also prove expiry, disconnect, popup attribution and broker restart behavior.
No personal cookie values appear in screenshots, logs or model tool results.

### 2. Make browser-use authority one coherent decision

Extend the existing protected agent Access action and its Designer mirror; do
not introduce a second grant mechanism or silently grant tools through generic
`toolPolicy`. A person granting use of their personal browser records the exact
agent, original UOA organisation/Team, human/profile owner, allowed use and
revocation generation in the same action as the browser verb bundle.

Organisation-admin permission to enable tools is not authority over another
person's website logins. Team-wide browser grants continue to permit unsigned
public browsing. Only the profile owner can authorize their personal state;
other humans using the same agent resolve to their own profile or unsigned
browser, never to its creator's login state.
Current protected Access controls are owner/admin-only. Keep that administrative
tool gate, and expose an owner-only personal-profile authorization within the
same owning surface once organisation policy permits browser use. An ordinary
member may authorize/revoke their own profile without gaining protected-tool
administration or access to anyone else's profile. An administrator who owns
the chosen profile can satisfy both checks in one coherent grant action.

Routine authorized browser work receives no repeated per-tab/site permission
prompt. Honor a deliberately restricted verb/site grant when one exists.
When a standing personal grant exists, ordinary Open resolves that profile
without requiring the model to guess `mode: mine`. Explicit ephemeral browsing
remains available. A lost or revoked personal grant never silently falls back
to a different profile or an unsigned session while claiming signed-in access.
Scheduled use may reuse a standing owner grant only when the original job
authorizer and current profile entitlement match; an unknown principal never
falls back to another person's jar. Revocation takes effect at every actual
dispatch and stops the revoked lease before further observations/actions.

Astra's source review at foundation `68eb96dc7` distinguishes consent from
executable source authority. Standing browser consent has its own generation
and revocation lifetime. Ordinary logout retires the original run's authority;
a genuinely new, independently admitted owner run may reuse unrevoked consent.
Old queued, continued or configured work must retain its frozen original SID
and source, and cannot borrow the new login. Renewal of an expired configured
source is a separate authorized action, never a consequence of browser consent.

Create consent through a closed native command requiring an independently
admitted interactive human equal to the stable profile owner, with the existing
protected-tool policy. Preserve immutable issuing SID/generation, subject/UOA
epochs and exact org/Team as historical consent provenance; later admission
checks current consent and the new run's independent source. Neither agents nor
jobs nor an administrator acting for another owner can mint this consent.
Explicit account-wide security revocation invalidates standing consent too;
ordinary logout alone does not. Do not reuse the temporary
`BrowserPersonalAccessGrant` producer or generic configured-source capture:
the former is run-bound, and the latter's administrative actor exception is
not authority over another person's cookies.

### 3. Separate the human profile from agent tabs

Introduce domain-owned personal-profile, managed-engine and agent-tab-lease
records in `@nessie/browser-cloud`, with database authority from `@nessie/db`.
Exact names and migration identifiers are implementation choices. Their roles:

- Profile: original organisation/Team, stable human reference, provider
  connection/context, lifecycle and epoch. Cookie/storage bytes remain in the
  provider's encrypted profile, outside transcript and tool schemas.
- Engine: one blocking provider session per profile, bounded TTL, immutable
  profile/connection ownership, broker control claim and confirmed teardown
  state. Its authority is not the source claim of the first opening run.
- Durable tab group: exact profile and agent ownership, saved tab handles,
  selected tab and restorable state, independent of an individual run's life.
- Run/control lease: exact profile/engine epoch, durable group, agent,
  thread/run authorizer and that run's independently proved original human
  source/claim. Target ownership and exclusive control are verified; arbitrary
  model-supplied CDP target IDs never establish authority. Two runs of one
  agent cannot concurrently control the same target. Human takeover pauses
  its target controller without borrowing or expanding either run's authority.

Add closed native catalogue commands for owner consent/profile assignment,
independently sourced lease admission/renewal, broker epochs/target dispatch
and result checks, and frozen provider-stop intent/outcome. The foundation's
original-browser teardown commands do not supply these new contracts. Engine
maintenance grants no page disclosure rights. Its bounded frozen stop authority
must remain usable after human leases become invalid, without allowing a
maintenance worker credential reads or page access; retain quarantine until
provider closure is confirmed. Preserve the temporary sign-in producer and its
original-source teardown protocol separately.

Separate who owns a profile from which permitted Browserbase connection pays
for its runtime. Use the authorized cascade only to select a new profile's
hosting account when policy permits;
do not demand a new personal key merely because a profile is personal. Do not
move an existing context to a different provider account: provider identity
remains pinned, and replacement requires explicit recovery.
Every later open resolves that pinned account/project, even after a newer,
more-specific connection appears. Paying-provider selection does not float
independently of the account that holds the existing Context.

Refactor the current per-run pool and mutable selected-page CDP client into
target-scoped channels through one broker. A claim fences the engine controller
across workers/API replicas. All worker and human API/canvas commands pass
through this authoritative broker; they cannot hold independent provider
sockets. Database epochs alone do not fence a paused old process's socket.
Serialize each command against revocation, shut down a stale controller, and
refuse replacement control until the old connection is proved unusable. If
that cannot be established, quarantine and confirm provider-session closure
before replacement. A command dispatched before loss of authority can have
an ambiguous outcome: record it, do not repeat the effect automatically, and
withhold observations/results obtained after revocation.
Every observation, navigation, download, popup and frame must
resolve an owned target. Captures never enumerate another agent's tabs.
Implement CDP target events and opener lineage: the current client ignores
unsolicited events and its target summaries omit opener identity. Unattributed
popups/orphan targets are unavailable until safely reconciled, not assigned
to whichever run lists them first. Origin/disclosure tracking belongs to each
consuming run/lease and its current target; engine-wide cached URL/authentication
facts cannot authorize a sibling's action. Recheck live authentication state
after another tab logs in or out.

Closing a logical agent browser closes/releases its tab group, not other
agents' work. Run termination releases that run's control lease rather than
invoking the current run-fused provider release; preserve its durable tab group
for resume. Closing the last engine-use lease releases and persists the engine.
Profile/connection revocation invalidates all leases and stops that engine;
run or agent revocation invalidates only its corresponding authority. Unknown
provider outcomes quarantine that engine; a new engine cannot race an unknown
old one. Human controls lease the displayed target/group; they do not seize
every agent's tabs. Per-agent viewport preferences apply to their own targets.

### 4. Replace the blanket private-chat veto with browser authority

Keep the disclosure gate for unrelated external writes. For cloud browser
verbs, authorize through the live browser/profile grant and target lease before
dispatch, rather than denying solely because private context exists or the
agent has ordinary `shared` kind. The policy change is explicit: ordinary
browser work may use private conversation material only when every consumed
private source has a known original author matching the profile owner and
the standing grant covers that use. This applies to Open/navigation URL egress
as well as actions. There is no blanket PA-only exception.

Browser grants do not permit disclosing another person's private source or
publishing personal-page output to a wider chat. Preserve consumed-source
provenance and original-author/destination checks for such transfers. Foreign
or unknown private-source authors retain the denial across all browser exports
unless a separate exact-source/content/destination author-consent protocol is
implemented. Adding that general protocol is outside this plan's initial
implementation; neither a profile owner's click nor a fresh run launders those
sources. Existing cross-origin approval covers selected Act gestures after
authenticated-site use, not Open/navigation URLs or consent from every original
author. Preserve that protection where a transfer exceeds the standing task
grant, but never treat it as foreign-source authorization. Routine work inside
the grant does not ask merely because a tab opens. No keyword/regex intent
matching decides this.

Distinguish absent operation, unloaded operation, missing provider connection,
invalid credential, revoked profile, busy/controlled target and expired engine
in bounded tool results. For unloaded operations name the catalogue load
action. Keep PR #1059's shared one-line guidance; do not reorder a prepared
batch or bypass authorization to make a load-and-call batch work.

### 5. Finish tab tools and the existing human surfaces together

Add explicit list/open/select/close-tab operations to the cloud browser
capability, resolving opaque tab handles within the calling lease. Keep the
closed page-action grammar; do not expose JavaScript evaluation, raw CDP,
selectors, cookie reading or provider live-view URLs as model tools. Native
executor tab support must use its own authorized transport if included, not
silently inherit cloud grants; unsupported transport operations report that
fact accurately.

The owning surface stays Agent Access/Tools and the existing browser panel.
In-context doorways remain the conversation Browser rail/header action and
sign-in card. Reuse the current canvas/tab strip/resume components and navigation
framework. The owner can see whose profile is in use, the agent's tabs, and
revoke/reset through existing browser/account controls. No parallel settings
page or extra diagnostic dashboard is needed.

The normal sign-in handoff signs into the standing personal profile and resumes
the exact waiting run; authorized sibling agents then reuse that login. Preserve
explicit temporary/no-save browsing as a distinct mode. Its existing origin and
expiry constraints remain true; do not silently turn temporary sessions into
durable grants. Update labels and all seven locales to explain the two modes.

### 6. Migrate and verify without losing saved sign-ins

Inventory per-agent contexts by exact proven owner and provider connection.
Offer the owner a source-profile choice when multiple jars exist. Never merge
conflicting website accounts or replace a context silently. Reuse the selected
provider context, migrate tab ownership and preserve unselected jars for
explicit recovery. Unsigned team jars stay unsigned; legacy human-signed team
jars remain quarantined until an independently proved owner chooses recovery.
Migration is a drain-and-switch: confirm old sessions closed, wait for provider
persistence, and disable old admission/workers before the new broker reuses a
Context. Enforce one writer across both versions. Rollback similarly drains
the new engine and confirms persistence before restoring old admission; old
and new implementations can never persist the same Context concurrently.
Saved URLs alone promise navigation restoration, not live tab-scoped session
storage or an in-progress form. Define/test the supported restoration contract
and surface any unrecoverable tab state rather than claiming full recovery.

Use new immutable migrations atop the integrated authority foundation. Add
forced RLS/composite lineage for new records, bounded profile reset and
source-revocation teardown. Resetting one tab group must not delete a profile
or log out all agents; resetting a personal profile explicitly names its
broader effect. Disconnect/rekey continues to refuse while cleanup still
needs the existing key.

## Acceptance and release evidence

1. Real DeepSeek private conversation: grant Browser once, discover/load through
   the catalogue, open/observe/act, create/select/close owned tabs, complete the
   requested task and verify persisted tool/run outcomes. No browser-panel click
   or manual tool-discovery coaching is required.
2. Two authorized agents for the same owner/Team share a controlled website's
   login immediately, retain separate tab lists/active targets, and survive
   closing one agent, restarting the broker, and releasing/reopening the engine.
3. Another human, Team, organisation, ungranted agent, foreign tab handle or
   stale source/lease gets no personal page content or controls. Test actual
   browser routes, frames, downloads, screenshots and stored tab metadata.
4. Revocation races with observations/actions, queued runs, human takeover,
   popup creation, expiry, reset and provider stop uncertainty. Actual provider
   effects and durable receipts must agree; no success is claimed for a denial.
   Include two runs of one agent, first-opening-run cancellation while a sibling
   continues, a paused old broker resuming after takeover, popup attribution,
   login/logout during sibling activity and old/new admission overlap on upgrade.
   Include logout followed by a new independently admitted owner run without
   repeated browser consent, refusal of old queued/configured work, Team
   generation change, missing/forged consent provenance, and engine teardown
   after every human lease becomes invalid.
5. Authorized owner-private context is usable; foreign private sources and
   wider output audiences retain their disclosure requirements. Shared-agent
   and Personal Assistant behavior follows the same profile authority.
   Verify unknown/foreign private-source content in Open/navigation URLs cannot
   bypass the gate. Test both non-admin profile owners and administrators
   without another person's personal entitlement.
6. Turbo suites run with dedicated migrated DATABASE_URLs and bounded
   concurrency. Add meaningful focused authorization/target/lifecycle tests,
   fresh upgrade-path proof and headless desktop/phone Playwright flows, with
   durable fixtures rather than assistant prose as the assertion source.
7. Provider proof establishes Browserbase behavior separately from mocks;
   live-model proof establishes DeepSeek behavior separately from deterministic
   tool calls. Physical native/local-import claims require their own named-host
   installed-release evidence. No local importer release is assumed.

Implementation updates the browser plans, disclosure standard, personal-assistant
tool standard, agent voice, affected brief goals and the AGENTS/CLAUDE signposts
for any changed tool surface. All delegated branches, if requested, integrate
into one implementation PR. Required green checks precede merge; exact-SHA
deployment and the post-deployment private-chat flow are separate evidence.
