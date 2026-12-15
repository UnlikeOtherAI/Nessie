# DeepCRM — automatic team CRM, with one person per call

Authoritative standard for DeepCRM as a source of agent tools. `AGENTS.md`
carries the one-line invariant and points here; **this file is the rule**.

Approval cards persist stable requester/team references with null profile labels.
After existing visibility checks, their API response projects the requester's
current permitted name and exact selected team's canonical name using the
original viewer proof. Missing person names remain null; directory outages fail
with the existing retry response, never an older approval snapshot. The card
hides decision actions during an outage and offers Retry for that exact request. Continuation
work re-reads the requester through its original scoped worker person reader and
uses generic selected-team wording, without a copied team profile. Local mode
continues to read its own identity data. Historical snapshots are handled by the
[reviewed authority cutover](uoa-authority-cutover.md).

Resolve prepares display labels before the decision mutation. Its final response
reuses only those labels when requester/team references still match, so a later
directory outage cannot report a failed decision after it committed. No directory
network call runs under the decision lock or after the mutation.
The design and its reasons are
[`docs/plans/2026-09-28-deepcrm-agent-tools/`](../plans/2026-09-28-deepcrm-agent-tools/overview.md);
the people-facing half that shipped first (Clients reading DeepCRM as the
reader) is in [MCP connectors](mcp-connectors.md) → "DeepCRM endpoint". How
it is verified is [`docs/testing/deepcrm-agent-tools.md`](../testing/deepcrm-agent-tools.md).

## The tool set is DeepCRM's `tools/list`, never a list Nessie keeps

- **Nessie declares no DeepCRM tool.** The `deep-crm` manifest
  (`packages/mcp-manage/src/integration-plugin-manifests/deep-crm.ts`) has
  `mcp.tools: []` and `toolBundleRef: null`. A team's rows are DeepCRM's own
  `tools/list` — name, title, description, input schema, annotations — projected onto
  the team's managed `McpServerInstance`. A tool DeepCRM adds, changes or
  retires reaches agents on the next sync with no Nessie change. Copying the
  list into Nessie (the DeepWater contract-file pattern) is the drift this
  rule exists to prevent.
- **Group and access class come from the tool's `_meta`, and nothing else.**
  `_meta["live.deepcrm/group"]` is `{ id, label, order }` and
  `_meta["live.deepcrm/access"]` is `standard` or `explicit`
  (`deepCrmToolClass` in `packages/mcp-manage/src/deepcrm-tool-class.ts` reads
  a descriptor; `deepCrmToolClassFromMetadata` in `@nessie/schemas` reads the
  class back off a stored row, for the API, the worker and the admin alike). A
  missing or unreadable access class is `explicit` — a tool DeepCRM forgot to
  classify waits for a grant and can never arrive on by default. A missing or
  malformed group is `null`, drawn as *Other* (order 999). Nessie never infers
  either from a name prefix ([tool categories](tool-categories.md)) and holds
  no group table: the picker orders groups by DeepCRM's `order` and labels them
  by DeepCRM's `label`.
- **One projection, `projectDeepCrmTeamTools`** (`deepcrm-projection.ts`),
  called by automatic connection, the mapping save, Refresh, Sync as me and the worker sweep —
  never by anything that talks to DeepCRM itself, so a probe that fails leaves
  the previous projection in place. In the caller's transaction, under the
  `deep-crm` product transition lock (`runWithProductTransitionLock`, a key
  distinct from DeepWater's), it:
  - refuses the whole list (`DEEP_CRM_TOOL_LIST_MALFORMED`) when it is empty,
    a tool has no name or no object input schema, or a name repeats, and
    refuses a name over 60 characters (`DEEP_CRM_TOOL_NAME_TOO_LONG`) rather
    than truncating it into a collision — a broken list never replaces a good
    one;
  - refuses without a sync identity (`DEEP_CRM_SYNC_IDENTITY_REQUIRED`) or with
    one signed in to another UOA team (`DEEP_CRM_SYNC_IDENTITY_WRONG_TEAM`);
  - writes the rows through the generic `projectMcpToolDescriptors` with the
    DeepCRM `classify` hook (`metadata.requiresExplicitGrant` for an explicit
    tool, `metadata.deepCrm = { group, access }` beside the annotations; the
    row's `label` is DeepCRM's MCP `Tool.title`, or the name while a tool has
    none, rewritten on every sync — a new title is a `changed` descriptor, and
    since the grant fingerprint leaves the title out, no grant goes stale), sets
    every listed row `active` (the integrated CRM tools are admitted by their declared access class),
    and **deletes** every row DeepCRM no longer lists, sweeping their policy
    keys from every agent (`pruneAgentToolPolicyKeys`) — a retired tool leaves
    nothing behind, not a `pending_review` ghost;
  - **re-pins** every allowed grant on a row whose descriptor changed but whose
    name and access class did not (`synchronizeMcpAgentGrant`, agent locks in
    id order after the product lock), and deletes every grant on a row whose
    class changed either way: `standard → explicit` goes dark until an owner
    grants it, `explicit → standard` is on by default;
  - auto-grants the organisation's Personal Assistant each new explicit row, as
    every projection does;
  - writes the sync state onto `ProductTeamEnablement.metadata`
    (`DeepCrmSyncStateSchema`: the sync identity, `toolListEtag`,
    `lastSyncedAt`, `lastAttemptAt`, `health`, `healthReason`,
    `healthRevision`, counts, and DeepCRM's guides) and returns what changed.
  The audit entry, the realtime refetch and the owners' alert are the caller's,
  after commit, from that result (below).
- **One read of DeepCRM for every caller.** The list, the guides and the health
  bookkeeping live once in `@nessie/mcp-manage`, called by the API's save and
  sync route and the worker's sweep alike: `readDeepCrmTools`
  (`deepcrm-sync-read.ts` — `tools/list` with its build etag, and an unchanged
  etag as `unchanged`; `crm://help/filtering`, `crm://help/limits`,
  `crm://templates` and the prompts as guides, each cut to 32 KiB with a marker
  line and prompt text's `crm_` names rewritten to `mcp_crm_`; a guide that
  could not be read keeps its stored copy), `recordDeepCrmSyncAttempt`
  (`deepcrm-sync-state.ts` — a sync that did not re-project: the timestamps,
  the health and its reason, `healthRevision` bumped on a transition) and the
  announcements (`deepcrm-announce.ts`).
- **Projected names are `mcp_crm_<rest>`.** The toolset's allocator reserves
  the managed DeepCRM names (and DeepWater's) against private connectors, so a
  private connector that also names `crm_record_get` is suffixed, never the
  managed one.

## Automatic team connection

DeepCRM is the sole CRM store. Nessie binds the selected team's stable UOA
organisation/team IDs automatically, using the standard `person` / `name` /
`emails` / `phones` mapping. It never copies UOA profiles or creates another CRM
store. An existing mapping is retained. Team names are read from UOA for the response
through the shared selected-team reader, never copied into local team rows.
Historical HubSpot authority IDs are
never reinterpreted as DeepCRM IDs; their record links require a reviewed migration.

`GET /api/v1/comms/crm-authorities` and the integrated products read prepare a
missing connection through `automaticallyConnectDeepCrm`. The first eligible
owner/admin session prepares DeepCRM's standard schema and projects its own
`tools/list`, with that person as the sync identity. On the Clients read it also
adds the standard Clients record types (Locations and the rest) to new and
existing teams ([Clients CRM](clients-crm-records.md#standard-record-types-are-installed-automatically)).
Ordinary members can obtain
the scoped binding but cannot borrow an administrator's authority for schema
provisioning. UOA and DeepCRM continue to enforce the caller's live access.
A failed preparation leaves no partial tool projection and retries on the next
read. Existing projections retain their normal sweep and repair flow.
An invalid saved mapping remains readable in CRM settings so its owner can
correct the fields; a mapping error never turns the settings read into a dead end.

Clients → CRM settings is the home for advanced field mappings and connection
repair. It contains no provider picker, service token or CRM onboarding.
`PUT /api/v1/comms/crm-authorities/:teamId` accepts only DeepCRM mappings, still
requires a human administrator and CSRF admission, and refuses changes while
record/list links refer to the authority. Preparing a mapping probes the schema
and tool list before its transactional write. There is no independent enable
switch on the app page.

The products list's `crm` block remains the single readiness verdict for all
surfaces. Its compatibility state `not_selected` now means the automatic team
link is absent; `not_synced` means a binding exists without a complete tool
projection. Missing instance credentials, failed UOA access and upstream outages
remain explicit failures. The UI must never present those states as a choice
between CRM stores. HubSpot is only an agent connector; see [HubSpot](../hubspot-sync.md).

## The sync identity, the sweep and its health

- **Sync reads as a person, never anonymously.** Enable and Refresh read as the
  live presser; Sync as me (`POST /api/v1/integrations/products/deep-crm/sync`
  with `{ adoptIdentity: true }`) also makes the presser the **sync
  identity** — the captured UOA identity the sweep signs as. The route needs a
  team context and a team whose CRM is DeepCRM (`409 DEEP_CRM_NOT_TEAM_CRM`), a
  caller who may configure it (`403 DEEP_CRM_SYNC_FORBIDDEN`), this Nessie's
  DeepCRM caller (`503 DEEP_CRM_UNAVAILABLE`, `details.reason: 'not_configured'`)
  and a UOA sign-in for the team (`403 DEEPCRM_SIGN_IN_REQUIRED` — never 401,
  which the admin's client reads as an expired session); an
  unreachable DeepCRM or a malformed list is `503 DEEP_CRM_UNAVAILABLE` with its
  reason and leaves the projection untouched. A team with no projection yet
  always adopts the caller.
- **The sweep** (`worker/src/control/deepcrm-tools-sweep.ts`) re-reads every
  enabled team every six hours (`NESSIE_DEEPCRM_TOOLS_SYNC_INTERVAL_MS`), one
  replica per tick under `withSweepLock`, self-gated on
  `metadata.sync.lastAttemptAt`, at most fifty teams a tick, each in its own
  transaction, signing the list call as the sync identity. DeepCRM's list etag
  is its server build: an unchanged etag moves the two timestamps and nothing
  else. Outcomes:
  - a changed list is projected and audited (`integration.deepcrm.tools_synced`,
    counts and names, never schemas);
  - DeepCRM unreachable, a timeout or overload → `health: 'unavailable'`,
    reason `deepcrm_unreachable`, projection kept, no alert;
  - UOA refusing the sync identity (`classifyDeepCrmCallFailure` → `identity`),
    or a projection refused as another team's → `needs_reauthorization`,
    reason `uoa_refused`; the team is skipped until someone presses Sync as me,
    and agents keep working, since their calls sign as their own person;
  - Nessie refused by UOA or DeepCRM itself → `unavailable`, reason
    `deployment_fault`, logged (an operator's problem, counted on Overview);
  - a malformed list → `unavailable`, reason `malformed_list`.
- **The website chat's CRM capture signs the same way, as one named
  person.** `comms.website_chat.crm_capture`
  (`worker/src/control/website-chat-crm-capture.ts`, its identity in
  `website-chat-crm-identity.ts`) writes a website visitor who gave an email
  into the team's DeepCRM as the widget's `crmIdentityUserId`, and only as
  them: the sweep's signer (`humanToolCallHeaders`, `actor: "human"`, no
  agent) for that person's stored UOA subject and token version — their
  `nessie` `ProductAccountLink` — in the CRM authority's UOA team, over
  `deepCrmCallTransport`. It calls what the Clients customer facade calls
  for this (`@nessie/team-admin` `comms-deepcrm-customer.ts`) and nothing
  else: `crm_records_query` to find the person by the mapped email,
  `crm_schema_get` and `crm_record_create` to create them (`source: inbound`
  where the live schema holds that choice), `crm_activity_log` for one
  inbound `message` keyed by the conversation, and `crm_note_add` for
  accepted terms. Before the first call of every run it reads that
  person's standing again — UOA's `/org/me` through the stored identity must
  list the widget's team — and when they have lost it, or UOA refuses to
  mint for them, it calls nothing more, logs why and is not retried: there
  is no other person, sync identity or system to fall back to, and nothing
  works again until the widget names somebody who stands in the team. An
  `input_required` answer ends it the same way, since nobody is present to
  decide ([website chat](../plans/2026-10-16-website-chat/api.md) → "Whom
  the CRM capture acts as").
- **Identity lookups respect the live DeepCRM attribute shape.** The mapped
  email or phone field may hold one value or several. `findByIdentity` reads
  its schema, uses `contains` for a multi-value field and `eq` for a scalar,
  then verifies the returned address or number exactly before linking a
  Clients contact. DeepCRM rejects a scalar `eq` operand for a multi-value
  email field, so this lookup must not guess the field's shape.
- **Health follows [capability health alerts](capability-health-alerts.md).**
  Every health transition bumps `healthRevision`. The sweep hands each outcome
  to its `DeepCrmSweepNotifier` after commit — `toolsSynced` with the tools that
  now wait for a grant (`deepCrmToolsNeedingGrant`: added as explicit, or moved
  `standard → explicit`), `needsReauthorization` with the revision it bumped to,
  and `healthChanged` for any other transition (DeepCRM became unreachable, or
  answered again). The default notifier and the API's sync route call the same
  `deepcrm-announce.ts` functions. Two bell kinds, one row per active
  **organisation owner**, exactly once through the existing
  `user_alerts (user_id, event_key)` uniqueness, bell rows only (no push):
  - `deep_crm_tools_changed`, keyed `deep-crm-tools-changed:<teamId>:<etag>`
    (the sync's time when DeepCRM sent no etag) — once per DeepCRM build that
    brought tools waiting for a grant; it opens
    `/admin/apps/deep-crm?tab=agents`. The first projection of a team — the
    Clients save, or the first Sync as me — tells nobody: the person who set it
    up is looking at the result. Nothing is granted silently.
  - `deep_crm_sync_health`, keyed `deep-crm-sync:<teamId>:<healthRevision>` —
    once per transition into `needs_reauthorization`; it opens
    `/admin/apps/deep-crm`, where Sync as me is.
  Both point at the team's enablement and are revalidated on read
  (`visibleUserAlertWhere`): they surface only while the recipient is still an
  owner and the team is still on DeepCRM, and the sync-health row stops
  surfacing the moment someone presses Sync as me. `unavailable` rings nobody:
  agents keep the tools they have and the app page says when DeepCRM was last
  reached. Admin › Overview counts teams in `needs_reauthorization`
  (`deep_crm_sync_needs_reauthorization`), opening the app page.
- **Every change to a team's DeepCRM redraws what is open.** The authority save
  (on and off), every sync-route outcome (a projection, an unchanged list, a
  health that moved) and every sweep projection or health transition publish
  `integration.product.updated { productSlug: 'deep-crm', teamId }`
  (`publishDeepCrmProductUpdated`) in the ordinary realtime envelope on the
  **organisation** lane — there is no team lane, and the payload names only the
  team: every refetch it causes is the viewer-scoped read, which is the
  permission check. The admin handles it twice over — the activity socket's
  organisation subscription (`facades/agents/realtime.ts`) and the shell's
  event stream (`useDeepCrmProductEvents`, `facades/integrations/deep-crm-events.ts`,
  mounted once in `AdminShellLayout`) — both invalidating the same DeepCRM
  reads (`DEEP_CRM_DEPENDENT_KEY_PREFIXES`: the products list, the agent-tools
  read, the tool groups and the tool registry), so an open
  Access tab or app page shows a new tool and loses a retired one without a
  reload. Reading it twice costs one refetch, never a wrong screen.

## Grants: per tool or per group, through the one writer

- **A group is a fan-out, never a key.** A standard row is deny-mode: on unless
  the agent's `toolPolicy[rowId]` is `false`, switched through the generic agent
  PUT by anyone who may edit the agent. An explicit row is allow-mode: on only
  with `toolPolicy[rowId] = true` **and** a fingerprinted `ToolGrant`, written by
  an organisation owner through `setAgentToolPolicyForRegistryEntry` (one row)
  or `setAgentToolPoliciesForRegistryEntries` (the batch,
  `PATCH /api/v1/integrations/mcp/tools/policy-targets/:agentId`, 1–100 distinct entries, all or
  nothing, the product locks by slug then the agent lock, audited once as
  `agent.tool_policy.batch_set`; a standard row in the batch is
  `400 TOOL_EXPLICIT_POLICY_NOT_SUPPORTED` naming it, a row the sweep removed
  `404 TOOL_REGISTRY_ENTRY_NOT_FOUND` naming it, and DeepWater rows keep their
  own guards). No bundle marker, no group table: "the Records group is on" is a
  reading — all, none, or mixed — and the picker draws mixed rather than
  rounding it.
- **The member-safe read decides what is drawn.**
  `GET /api/v1/integrations/products/deep-crm/agent-tools?agentId=` is readable by
  anyone who may see the agent, assembled field by field from narrow selects so
  no endpoint, credential reference or transport config has a field to leak
  through, and lists one section per team whose managed instance the viewer may
  see (the Clients team rule). Each row's `enabled` is `isMcpRegistryRowExposed`
  over an in-scope context — what the worker would expose — and `stale` marks an
  explicit grant whose fingerprint no longer matches (drawn off, with why).
- **The picker** (`ToolPicker`, `deepCrmToolSections`) draws one level-1 section
  per team — *DeepCRM*, or *DeepCRM · <team>* when there are several — between
  the builtin categories and Connected apps, closed at rest with its count, and
  DeepCRM's groups inside it as level-2 rows with their own switch (`true`,
  `false` or `mixed`; pressing mixed turns the group on). A member who may edit
  the agent moves the standard rows only (explicit rows are drawn disabled, the
  owner-or-admin note once above the list); a reader sees every switch disabled;
  the Personal Assistant's page draws every row on. Save sends the batch (or
  single) PATCH for explicit rows first and the agent PUT for everything else
  last; a failed PATCH leaves the PUT unsent and names the tools, and a row the
  sweep removed meanwhile is dropped and named ("DeepCRM removed …; the rest
  were saved"). `#agent-tool-deep-crm` opens the section on arrival.
- **Doorways.** The Access tab's *Computers, apps and research* rows say, per
  team, how many DeepCRM tools the agent holds and whom it acts for when the
  viewer asks it; without DeepCRM they name the switch (owners and admins get
  the Clients link, members are told who can). The app page's hero offers
  Refresh tools / Sync as me; its About tab lists DeepCRM's groups in DeepCRM's
  order with how many tools each holds and how many wait for a grant, from
  `GET /api/v1/integrations/products/deep-crm/tool-groups` (the session team's
  rows with no agent; `team: null` until its tools have been read), and counts
  no account — the team's managed instance is nobody's account. Its Agents tab
  is the app-wide list, one partial-aware switch per agent over the team
  instance's explicit rows (owners), each with **Choose tools** →
  `/admin/agents/<id>?tab=access#agent-tool-deep-crm`. The Clients page carries
  the same line under the automatic DeepCRM connection. The Designer grants a whole group
  in one `agent_tool_access_set` naming exactly one of `toolRegistryEntryId` or
  `toolRegistryEntryIds` (1–100, all or none; a standard row is refused as
  `TOOL_EXPLICIT_POLICY_NOT_SUPPORTED` — the Designer switches those through the
  agent update it already holds). The Designer's catalogue block and the
  Personal Assistant's `agent_tool_catalog` list DeepCRM by team and group with
  each group's standard and explicit counts, never seventy-five rows among the
  connectors (`packages/team-admin/src/deepcrm-catalogue.ts`). When UOA owns the
  team name, this stored-row catalogue says *a team* rather than reading a
  second local copy of that name.

## One person per call

- **The person is the one whose UOA identity the run carries**
  (`resolveDeepCrmPerson`, `packages/runtime/src/deepcrm-mcp-identity.ts`), in
  this order: no person (an agent actor with no `effectiveUserId` — a ticket
  wake, a document review, an event or webhook fire) is `no_person`; a user
  actor whose `effectiveUserId` names someone else (a Personal Assistant
  presence answering somebody who is not its principal) is `person_mismatch`;
  no `uoaIdentity`, a null `tokenVersion` or null org/team is `not_signed_in`;
  an identity for another UOA org or team than the connector's is
  `wrong_team`. A captured launch origin (schedules, Personal Assistant
  triggers, channel-policy work, specialist assignments, peer delegation) sets
  both, so those runs act for their author or requester.
- **A run with no person holds no DeepCRM tools.** Run setup resolves once per
  managed DeepCRM row's team; a refused run gets no DeepCRM entries, so
  `tool_catalog` never lists the capability, and the toolset keeps the refusal
  so a remembered name is answered with the refusal sentence
  (`deepcrm-refusal-copy.ts`), and the routing block says it in one line. A
  Nessie without the app key or UOA signer withholds every row as
  `unavailable`.
- **Every call goes through the one caller.** `agentToolCallHeaders` signs
  `X-Nessie-Context` as the person (`sub`) with the agent's provenance
  (`agentId`, `runId`, `toolCallId`), the delegation `jti`, the tool and
  DeepCRM's canonical `args_sha256` over the arguments alone, no `actor` claim,
  and a 120-second expiry; `listCallHeaders` signs list, resource, prompt and
  Task calls with no tool binding. The worker's transport
  (`deepcrm-transport.ts`) is the instance-level `NESSIE_DEEPCRM_MCP_URL`, the
  app key as bearer and `statelessMcp: true` — never a URL or credential read
  from a stored instance. A missing provider tool-call id refuses before the
  network (`DEEP_CRM_TOOL_CALL_ID_REQUIRED`). The call is the row's original
  name with the agent's arguments and a 20-second timeout.
- **Answers go back as DeepCRM gave them.** A complete answer is its structured
  content; an error is DeepCRM's `{ code, message, next, … }` verbatim, with
  one Nessie sentence added only for `POLICY_DENIED` (who can); a transport
  failure says DeepCRM did not answer and leaves the retry to the model; UOA
  refusing the person is classified `requester_identity`, so an unattended run
  fails once and its trigger moves to `needs_reauthorization`. The dispatch's
  fresh re-read refuses a row changed or un-granted since the run started, in
  DeepCRM's words. Every dispatch writes one cost-free `connector_usage_events`
  row (`recordMcpConnectorUsage`): DeepCRM calls are operational and unmetered.
- **Long-running work.** Nessie declares exactly three tools of its own for
  DeepCRM — `mcp_crm_task_get`, `mcp_crm_task_result`, `mcp_crm_task_cancel`
  (`deepcrm-task-tools.ts`) — forwarding the `tasks/*` protocol methods that
  `tools/list` cannot carry, over the same signed transport; present whenever
  the run holds any DeepCRM tool, absent from the picker.
- **What the model sees.** DeepCRM is its own `tool_catalog` capability,
  `deep-crm`, with DeepCRM's groups in DeepCRM's order plus *Long-running
  work*, a Nessie brief under 600 characters naming the team and the person,
  and DeepCRM's own guides as the last sync stored them (`crm://help/*`,
  `crm://templates` and the prompts, `crm_` rewritten to `mcp_crm_`). A
  `connected-apps` page never lists a DeepCRM row. The routing block
  (`execute/deepcrm-routing.ts`) names only tools the run holds. It sends the
  model straight to the call: `tool_catalog` `load` with capabilityId
  `deep-crm` and the operation ids it needs, no `list` or `open` first, naming
  the held core ids — the schema read (`crm_schema_get`), the reads
  (`crm_records_query`, `crm_search`, `crm_record_get`) and the writes
  (`crm_record_create`, `crm_record_update`, `crm_record_assert`) — and, when
  it holds the schema read, says to read an object type's detail
  (`crm_schema_get` with `object_type`) before the first write to it, because
  each attribute there carries an `example` value to copy. A run that holds
  none of the core ids gets no shortcut line and opens the capability. Every
  round trip before the first call is a model turn (20–45 s each on a slow
  model), which is why the block names the ids rather than the way to find
  them.
- **What a person sees.** Each step of a DeepCRM run reads in the "Thought
  process" dialog as what it does ([reply threads](reply-threads.md) →
  "Thinking surfaces show readable progress"): *Loading DeepCRM tools.*,
  *Using DeepCRM: Create record.* — DeepCRM's catalog label and the row's
  title, or the name in words without DeepCRM's `crm_` namespace
  (*record get*) while a tool has no title. Nessie's three Task follow-ups
  carry titles of their own (*Check task*, *Read task result*, *Cancel task*).
  No line carries an argument.
- **Disclosure.** Every DeepCRM result stamps the connector's team scope; a
  result carrying any record whose `visibility` is `users` or `private` also
  stamps the acting person's user scope (`deepCrmResultAudienceScopes`). In the
  person's own Personal Assistant DM both are implied by the destination when
  the person belongs to the connector's team, so an answer there is
  unrestricted and streams live
  ([disclosure-boundaries.md](disclosure-boundaries.md) → "A sole reader's own
  scope, teams and projects are implied by their room"). The private-conversation
  gate applies to the projected `mcp_crm_*` tools like every external tool.
  In a person's own DM with a shared agent, records are reached through the
  `clients_crm_*` builtins instead: the API admits that DM when its key names
  the person and they are its only member (`prepareClientsManagementActor`),
  and a write is released only when that person can read every source the
  run read ([requester authority](disclosure-boundaries/requester-authority.md)).

## `input_required` is an approval card, and its continuation runs as the presser

- **One action, two answerers.** DeepCRM's `approval` elicitation (a
  deny-with-approval policy) and its `confirm` elicitation (a structural archive
  that hides values) both become one `ApprovalRequest` with action
  `deepcrm.tool.continue` (`requestDeepCrmDecision`, `deepcrm-mrtr.ts`), written
  once per `(run, tool call)` and matched on tool and argument hash, so a
  redelivered job finds its request. `context.deepCrm` is what the card reads
  (DeepCRM's message, the tool, the requester, the agent, the team, the
  arguments summary, and `requiredRole` — for an approval, DeepCRM's own
  `params._meta["live.deepcrm/required_role"]`: `owner` for erasure and
  suppression removal, `admin` when a DeepCRM older than the key sent none, and
  `owner` for a value Nessie does not know, so an unknown requirement is never
  under-enforced; `null` for a confirmation); `resumeState.deepCrm` is server-only
  (the frozen arguments, the row and its fingerprint, the elicitation key and
  schema, DeepCRM's `requestState` verbatim, the UOA org and team). A
  confirmation is pinned to the person (`requiredApproverUserId`) and expires in
  14 minutes; an approval expires in 23 hours — both inside DeepCRM's own TTLs.
  The team's owners and admins other than the requester are told. The model
  never sees `requestState`, and a sub-agent's call opens no request.
- **The run parks** with the approval sentence as its last tool result, exactly
  as the builtin gate parks. The suspension reads the request row's own action,
  so the card in the conversation and `approval.needed` both carry
  `deepcrm.tool.continue`, and `ApprovalGate` draws DeepCRM's card when either
  the card's action or the row's is DeepCRM's.
- **Who may press is decided at resolve**, from the presser's live standing
  (`deepCrmApproverRefusal`, `api/src/services/deepcrm-readiness.ts`): a UOA
  sign-in for the request's UOA org (`403 DEEPCRM_SIGN_IN_REQUIRED`); a
  confirmation only by its person (`403 APPROVER_REQUIRED`); an approval never
  by its requester (`403 DEEPCRM_APPROVER_MUST_DIFFER`) and only by a role that
  satisfies the required one — an owner satisfies admin, an admin never owner
  (`403 DEEPCRM_APPROVER_ROLE_REQUIRED`). The card reads the viewer's standing
  from the products list's `crm.viewer`, so it never offers a press the route
  refuses, and says who may press in words.
- **Approved or rejected, the run resumes as the presser.** The effect
  (`resumeDeepCrmRunFromApproval`) enqueues the continuation with
  `actorContext.approval.approverIdentity` (the presser's UOA identity), one
  prepared call `approval:<id>` with the frozen arguments, and
  `deepCrmContinuation { approvalId, decision, note }`. The worker runs that
  call before any model turn: it consumes the proof once
  (`consumeDeepCrmApprovalProof`; a second delivery sends nothing), re-checks
  the row (gone or changed → the request closes `expired` with
  `tool_changed`), and re-issues the frozen call with `inputResponses` and the
  echoed `requestState`, **signed as the presser** — DeepCRM records the agent
  as the actor and the approver for this one write. A declined confirmation
  sends nothing. A second `input_required` is a fresh request. An expired
  request closes the parked run with a line saying nobody decided within its
  window.

## Where to look

Bound approval recipients come from the selected team's live UOA roster using
the original caller's prepared authority and the app's assurance resolver.
An explicit null organisation role excludes an inactive recipient; a missing
or unknown role makes the read unavailable. An inactive original caller is
denied. A team role never supplies organisation authority.
The shared approval audience is an opaque process-local receipt. PA card delivery
consumes the original human custody and current selected-team entitlements inside
the same transaction that creates its home and card. Its validity follows the
existing admission deadline; it adds no separate TTL or verified boolean. No
network request runs under those locks, and bound delivery never consults local
membership rows.

| Concern | Code |
|---|---|
| Classes, projection, locks, batch writer | `packages/schemas/src/deepcrm.ts`, `packages/mcp-manage/src/deepcrm-tool-class.ts`, `deepcrm-projection.ts`, `product-transition-lock.ts`, `agent-tool-policy-registry.ts` |
| Reading DeepCRM, sync state, announcements | `packages/mcp-manage/src/deepcrm-sync-read.ts`, `deepcrm-sync-state.ts`, `deepcrm-announce.ts` |
| Person and signing | `packages/runtime/src/deepcrm-mcp-identity.ts` |
| Enable, disable, sync, readiness, agent-tools read | `api/src/services/deepcrm-*.ts`, `api/src/routes/integrations/deep-crm.ts`, `api/src/routes/comms/customer-authorities.ts` |
| Approval predicate and effect | `api/src/services/approvals.ts`, `approval-resume.ts`, `deepcrm-readiness.ts` |
| Toolset, dispatch, approvals, catalog, routing, sweep | `worker/src/run/deepcrm-*.ts`, `worker/src/run/tool-catalog-adapter.ts`, `worker/src/run/execute/deepcrm-routing.ts`, `worker/src/control/deepcrm-tools-*.ts` |
| Website chat CRM capture | `worker/src/control/website-chat-crm-capture.ts`, `website-chat-crm-identity.ts`; the facade in `packages/team-admin/src/comms-*customer*.ts` |
| Picker, app page, Clients line, approval card, live redraw | `admin/src/components/features/agents/designer/ToolPicker.tsx`, `admin/src/components/features/deep-crm/`, `admin/src/facades/integrations/deep-crm-hooks.ts`, `deep-crm-events.ts` |

Clients → CRM settings configures the authenticated active team
(`me.context.teamId`), without a second destination picker. The entitled
authorities read must contain that exact team; absence never selects another
team. Changing the shell team or authenticated account/organization resets
the form's mapping edits and saved feedback before the new team's mapping is shown. The API still checks
that team's configuration authority on every save.
