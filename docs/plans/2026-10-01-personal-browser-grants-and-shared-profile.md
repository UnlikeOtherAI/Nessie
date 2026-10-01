# Personal browser grants, shared login state and agent tabs

Date: 2026-10-01. Status: proposed; implementation has not started.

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

Do not create multiple `persist: true` sessions racing to overwrite one profile,
copy cookie payloads through an LLM, or build an eventual cookie-copy mechanism
as a substitute for shared live state. If the provider cannot support the
needed tab isolation and recovery, revisit the architecture with evidence.

## Implementation sequence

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

### 3. Separate the human profile from agent tabs

Introduce domain-owned personal-profile, managed-engine and agent-tab-lease
records in `@nessie/browser-cloud`, with database authority from `@nessie/db`.
Exact names and migration identifiers are implementation choices. Their roles:

- Profile: original organisation/Team, stable human reference, provider
  connection/context, lifecycle and epoch. Cookie/storage bytes remain in the
  provider's encrypted profile, outside transcript and tool schemas.
- Engine: one blocking provider session per profile, bounded TTL, connection
  identity, original source/claim authority and confirmed teardown state.
- Tab lease: exact profile/engine epoch, agent, thread/run authorizer, owned
  target IDs and per-tab active attachment. Target ownership is durable and
  verified; arbitrary model-supplied CDP target IDs never establish authority.

Separate who owns a profile from which permitted Browserbase connection pays
for its runtime. Reuse the authorized connection cascade when policy permits;
do not demand a new personal key merely because a profile is personal. Do not
move an existing context to a different provider account: provider identity
remains pinned, and replacement requires explicit recovery.

Refactor the current per-run pool and mutable selected-page CDP client into
target-scoped channels through one broker. A claim fences the engine controller
across workers/API replicas; database epochs and rechecked grants fence each
target effect. Every observation, navigation, download, popup and frame must
resolve an owned target. Captures never enumerate another agent's tabs.

Closing a logical agent browser closes/releases its tab group, not other
agents' work. Closing the last lease releases and persists the engine. Unknown
provider outcomes quarantine that engine; a new engine cannot race an unknown
old one. Human controls lease the displayed target/group; they do not seize
every agent's tabs. Per-agent viewport preferences apply to their own targets.

### 4. Replace the blanket private-chat veto with browser authority

Keep the disclosure gate for unrelated external writes. For cloud browser
verbs, authorize through the live browser/profile grant and target lease before
dispatch, rather than denying solely because private context exists or the
agent has ordinary `shared` kind. The profile owner can authorize use of their
own conversation in their browser; there is no blanket PA-only exception.

Browser grants do not permit disclosing another person's private source or
publishing personal-page output to a wider chat. Preserve consumed-source
provenance and original-author/destination checks for such transfers. Reuse the
existing cross-origin action approval when the actual data crossing requires
authority beyond the standing grant, rather than asking because an ordinary
authorized tab opened. No keyword/regex intent matching decides this.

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
5. Authorized owner-private context is usable; foreign private sources and
   wider output audiences retain their disclosure requirements. Shared-agent
   and Personal Assistant behavior follows the same profile authority.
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
