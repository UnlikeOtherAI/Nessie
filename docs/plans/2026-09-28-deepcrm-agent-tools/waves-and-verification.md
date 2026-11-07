# Waves, verification, standards, open questions

## Waves

Each wave is one worktree per agent, its own branch from the integration
branch, exclusive file lists — no two agents touch one file. Test files
follow their source (an agent owns the tests of the files it owns). Waves 2A,
2B and 2C start after 0 and 1 have landed on the integration branch; wave 3
after 2. DeepCRM's wave 1 is in the DeepCRM repository and is listed in
[deepcrm-changes.md](deepcrm-changes.md).

### Wave 0 — shared contracts (one agent)

```
packages/mcp-client/src/types.ts                    McpToolDescriptor.meta; McpToolResult.resultType/inputRequests/requestState
packages/mcp-client/src/client.ts                   normaliseCallResult passthrough; callTool continuation; elicitation capability; getTask/getTaskResult/cancelTask
packages/mcp-client/test/**                         + fixture server answering input_required, _meta, tasks
packages/schemas/src/deepcrm.ts                     (new) DeepCrmToolGroupSchema, DeepCrmSyncStateSchema, DeepCrmGuideTextSchema,
                                                    DeepCrmAgentToolsResponseSchema, DeepCrmReadinessSchema, DeepCrmContinuationSchema
packages/schemas/src/approval-records.ts            action 'deepcrm.tool.continue'; ApprovalContextSchema.deepCrm; ApprovalResumeState.deepCrm
executor/packages/protocol/src/access-context.ts              approval.approverIdentity
packages/schemas/src/jobs.ts                        RunExecuteJobPayload.preparedToolCalls, deepCrmContinuation
packages/schemas/src/integrations.ts                IntegratedProductResponse.crm
packages/schemas/src/tools.ts                       SetAgentToolPolicyEntriesRequestSchema
packages/schemas/src/index.ts
packages/runtime/src/deepcrm-mcp-identity.ts        resolveDeepCrmPerson, agentToolCallHeaders, listCallHeaders
packages/runtime/test/deepcrm-mcp-identity*.test.ts
packages/mcp-manage/src/deepcrm-tool-class.ts       (new)
packages/mcp-manage/src/deepcrm-projection.ts       (new) projectDeepCrmTeamTools
packages/mcp-manage/src/product-transition-lock.ts  (new) runWithProductTransitionLock; deepwater-transition-lock.ts delegates to it
packages/mcp-manage/src/deepwater-transition-lock.ts
packages/mcp-manage/src/mcp-tool-registry-projection.ts   classify hook
packages/mcp-manage/src/managed-products.ts         + 'deep-crm'
packages/mcp-manage/src/integration-plugin-manifests/deep-crm.ts   (new)
packages/mcp-manage/src/integration-plugin-manifests.ts
packages/mcp-manage/src/agent-tool-policy-registry.ts     setAgentToolPoliciesForRegistryEntries
packages/mcp-manage/src/agent-explicit-tool-access.ts     batch entry for the Designer's verb
packages/mcp-manage/src/mcp-instance-call.ts        callInstanceTool continuation passthrough
packages/mcp-manage/src/index.ts
packages/mcp-manage/test/**                         (the files above)
packages/team-admin/src/agent-tool-policy-core.ts   pruneAgentToolPolicyKeys
packages/team-admin/src/policy-check.ts             consumeDeepCrmApprovalProof
packages/team-admin/src/approval-request-create.ts  approverUserIds input
packages/team-admin/test/**                         (the files above)
api/prisma/migrations/20260929100000_deep_crm_product/migration.sql   (new) integrated_products 'deep-crm' → catalog b0c7e6d2-…-000000000003
api/src/db/seed-connectors.ts                       deep-crm authMethod bearer
api/test/seed-connectors*.test.ts, api/test/deep-crm-product-migration-postgres.test.ts (new)
```

The `integrated_products` row: `slug 'deep-crm'`, `name 'DeepCRM'`,
`category 'tool'`, `authMode 'uoa_sso'` (as the siblings; the DeepCRM caller
never reads a `ProductAccountLink`, so a missing link never blocks — the
login bootstrap creating one is harmless and verified tolerant in the
migration test), `mcpCatalogEntryId = DEEPCRM_CATALOG_ID`,
`pluginManifestRef 'first-party/deep-crm'`, `launchUrl null`,
`apiBaseUrl 'https://api.deepcrm.live'`, copied from the
`20260709121000_deepsignal_product` pattern.

### Wave 1 — DeepCRM (one agent, DeepCRM repository)

[deepcrm-changes.md](deepcrm-changes.md) → "File list".

### Wave 2A — API (one agent)

```
api/src/services/deepcrm-activation.ts              (new) enableDeepCrmForTeam, disableDeepCrmForTeam
api/src/services/deepcrm-sync.ts                    (new) probeDeepCrmTeam, syncDeepCrmTeam, adoptSyncIdentity
api/src/services/deepcrm-agent-tools.ts             (new) the member-safe read model
api/src/services/deepcrm-readiness.ts               (new) resolveDeepCrmReadiness → crm block
api/src/services/integrations.ts                    crm block on the deep-crm entry
api/src/services/approvals.ts                       deepcrm.tool.continue predicate
api/src/services/approval-effects.ts                effect → resumeRunFromApproval with approverIdentity
api/src/services/approval-resume.ts                 approverIdentity, preparedToolCalls, deepCrmContinuation
packages/team-admin/src/run-resume-core.ts                 payload passthrough
api/src/services/admin-overview.ts                  needs_reauthorization count
api/src/routes/integrations/deep-crm.ts             (new) POST …/deep-crm/sync, GET …/deep-crm/agent-tools
api/src/routes/integrations/products.ts             team-enablement refusal for deep-crm
api/src/routes/integrations/route-schemas.ts
api/src/routes/mcp/tools.ts                         PATCH /api/mcp/tools/policy-targets/:agentId
api/src/routes/comms/customer-authorities.ts        the enable/disable hook
api/src/routes/comms/customer-read.ts               deepCrmConnectionFor reuse (read only)
api/src/index.ts                                    route registration
api/test/**                                         (the files above; see "Verification")
```

### Wave 2B — worker (one agent)

```
worker/src/index.ts                                 createDeepCrmMcpIdentityServiceFromEnv; sweep registration
worker/src/run/deepcrm-transport.ts                 (new) isManagedDeepCrmCatalog, deepCrmCallTransport
worker/src/run/deepcrm-mrtr.ts                      (new) input_required → approval request; continuation re-issue
worker/src/run/deepcrm-refusal-copy.ts              (new)
worker/src/run/deepcrm-task-tools.ts                (new) mcp_crm_task_get/result/cancel
worker/src/run/mcp-toolset.ts                       the managed DeepCRM branch (build + dispatch)
worker/src/run/mcp-tool-names.ts                    managed-name union
worker/src/run/mcp-disclosure.ts                    deepCrmResultAudienceScopes
worker/src/run/tool-catalog-adapter.ts              the deep-crm capability, groups, guides
worker/src/run/execute/deepcrm-routing.ts           (new)
worker/src/run/execute/prompt.ts                    render the routing block
worker/src/run/execute/run-setup.ts                 resolveDeepCrmPerson per team; payload prepared calls
worker/src/run/execute/prepared-card-call.ts        preparedLoopInput from a payload (approval continuation)
worker/src/run/pa-tools/agent-access.ts             toolRegistryEntryIds[]; grouped inspect
worker/src/run/pa-tools/agent-catalogue.ts          DeepCRM groups in the catalogue block
worker/src/control/deepcrm-tools-sweep.ts           (new)
worker/src/run/**.test.ts, worker/test/**           (the files above)
```

### Wave 2C — admin (one agent)

```
admin/src/components/features/agents/designer/ToolPicker.tsx      subgroups, level 2, group switch, mixed state
admin/src/facades/designer/tool-catalog.ts                        DeepCRM sections from the agent-tools read
admin/src/facades/integrations/deep-crm-hooks.ts                  (new) useDeepCrmAgentTools, useDeepCrmReadiness, useSyncDeepCrm
admin/src/facades/tool-grants/hooks.ts                            useSetAgentToolPolicyEntries (batch)
admin/src/components/features/agents/AgentAvailableTools.tsx      save split; owner/member/read-only states
admin/src/components/features/agents/page/AgentAccessTab.tsx      the not-set-up doorway row; the "acts as" summary line
admin/src/components/features/deep-crm/DeepCrmTeamControls.tsx    (new)
admin/src/components/features/deep-crm/deep-crm-readiness-copy.ts (new) readinessCopy (throws on an unknown state)
admin/src/components/features/apps/AppDetailHero.tsx              deep-crm branch
admin/src/components/features/apps/AppAgentAccessList.tsx         Choose tools link
admin/src/components/features/apps/app-detail-view.ts             managed deep-crm tabs
admin/src/pages/comms/CommsCrmSettingsPage.tsx                    the readiness line, Sync as me, success copy
admin/src/components/features/channels/ApprovalGate.tsx           DeepCRM rows and viewer states
admin/src/i18n/locales/{en-GB,en-US,cs,de,fr,it,es}/deepCrm.json  (new namespace)
admin/src/i18n/locales/*/agents.json, apps.json, commsCrm.json, and the namespace ApprovalGate uses
admin/src/i18n/namespaces.ts, admin/src/i18n/catalogs.ts
admin/test/**                                                     (the files above)
```

### Wave 3 — verification and docs (one agent)

```
admin/e2e/deepcrm-tools/{index.html,fixture.tsx,run.mjs,helpers.mjs,fixture-server.ts}   (new) the fixture suite
admin/e2e/deepcrm-tools-real/run.mjs                                                     (new) the real-stack check
admin/package.json                                  test:e2e:deepcrm-tools, test:e2e:deepcrm-tools-real
admin/vite.config.ts                                NESSIE_DEEPCRM_TOOLS_E2E_FIXTURE
turbo.json                                          the flag in @nessie/admin#build env
docs/testing/deepcrm-agent-tools.md                 (new) suites, the production proof procedure
docs/standards/deepcrm.md                           (new)
docs/standards/mcp-connectors.md, tool-categories.md, approval-gating-spec.md, capability-health-alerts.md
docs/external-tool-integration.md                   §2 DeepCRM paragraph
docs/plans/2026-08-24-deepcrm-integration.md        superseded banner
AGENTS.md, CLAUDE.md
```

## Verification cases

Package tests run through Turbo with `DATABASE_URL` exported
(`docs/standards/testing.md`); DB suites live beside the existing ones
(`api/test/*-postgres.test.ts`, `worker/test/db/*.test.ts`).

### `@nessie/mcp-client` (wave 0)

1. `normaliseCallResult` keeps `resultType`, `inputRequests`, `requestState`
   when present and omits them when absent.
2. `callTool` with `continuation` sends `inputResponses` and `requestState` as
   params siblings of `arguments`, never inside `arguments`.
3. `listTools` copies `Tool._meta` to `meta`; `fingerprintMcpToolDescriptor`
   ignores `meta`.
4. The client declares `elicitation` and sends DeepCRM's required `_meta`
   (`protocolVersion`, `clientCapabilities`) and `Mcp-Method`/`Mcp-Name` —
   pinned against the fixture server so a future SDK bump cannot drop them
   silently.
5. `getTask`, `getTaskResult`, `cancelTask` round-trip against the fixture.

### `@nessie/mcp-manage` (wave 0)

6. `deepCrmToolClass`: both keys present; group missing → `null` group;
   access missing or unknown → `explicit`; malformed group → `explicit` with
   `null` group.
7. `projectDeepCrmTeamTools`: added / changed / removed / reclassified each
   way / re-pinned grants (a changed descriptor with an existing grant gets a
   new fingerprint; a `standard → explicit` row loses its grant; an
   `explicit → standard` row loses its grants and gains none); rows of a
   retired tool are deleted and their `toolPolicy` keys pruned from every
   agent; the PA is auto-granted every new explicit row; an empty or
   malformed list refuses without writing; a name over 60 characters refuses.
8. `setAgentToolPoliciesForRegistryEntries`: all-or-nothing; the lock order
   (product locks by slug, then agent); a standard row in the batch → 400
   naming it; a DeepWater row keeps its guards.
9. `runWithProductTransitionLock('deep-crm')` and DeepWater's lock do not
   serialise each other (distinct keys) and each serialises itself.

### `@nessie/runtime` (wave 0)

10. `resolveDeepCrmPerson`: every arm of the table in
    identity-and-forwarding.md — user actor, user actor with a different
    `effectiveUserId` (mismatch), agent actor with a captured origin, agent
    actor without (no person), `tokenVersion` null, org/team mismatch.
11. `agentToolCallHeaders`: the context carries `agentId`, `runId`,
    `toolCallId`, `sub` = the person, `delegation_jti`, `tool`, `args_sha256`
    over the canonical arguments, no `actor` claim, `exp − iat ≤ 120`;
    `listCallHeaders` carries no `tool`/`args_sha256`; the delegation cache
    key separates persons and teams.

### `@nessie/team-admin` (wave 0)

12. `consumeDeepCrmApprovalProof` consumes once (second call: zero rows);
    refuses a pending row and a wrong proof.
13. `createApprovalRequestOnce` with `approverUserIds` alerts exactly those
    and dedupes on `toolName` + `argsHash`.

### API (wave 2A)

14. `PUT /api/comms/crm-authorities/:teamId` with `deepcrm` provisions the
    instance, projects the fixture list, writes the enablement with the
    saving person as sync identity, in one transaction; a probe failure
    leaves no authority and no instance; `hubspot` on a DeepCRM team deletes
    the instance and rows, expires pending DeepCRM approvals with `team_off`
    and resumes their runs.
15. `POST …/deep-crm/sync`: the status matrix in team-enablement.md;
    `adoptIdentity` replaces the sync identity; an unchanged etag moves only
    the timestamps.
16. `GET …/deep-crm/agent-tools`: leak-proof (no endpoint, credential
    reference or transport config in any field — a shape test over the
    response); `enabled` equals `isMcpRegistryRowExposed` for an owner-granted
    explicit row, a stale grant (`stale: true`), a standard row switched off,
    and the PA; teams the viewer cannot see are absent; an invisible agent is
    404.
17. `PATCH /api/mcp/tools/policy-targets/:agentId`: owner-only; the error
    matrix; the audit row.
18. `GET /api/integrations/products`: the `crm` block in each of the five
    states, `viewer.role` from the live UOA team role, absent outside a team
    context; `PATCH …/deep-crm/team-enablement` → 409.
19. `resolveApprovalRequest` for `deepcrm.tool.continue`: sign-in required;
    confirm by the requester only; approval by a different person; role
    satisfaction (owner satisfies admin; admin does not satisfy owner; a
    member refused); the effect resumes the run with `approverIdentity`,
    `preparedToolCalls` and `deepCrmContinuation`; a rejection resumes too.
20. Admin › Overview counts teams in `needs_reauthorization`.
21. The `deep-crm` product migration is idempotent on a database that already
    holds the row; the login bootstrap tolerates the product.

### Worker (wave 2B)

22. Toolset: DeepCRM rows are offered in a user's interactive run, a schedule
    fire with a captured origin, a specialist assignment and the PA's own DM;
    withheld — with the refusal recorded — in a `ticket.work` run, a document
    review, an event fire, a PA presence answering a non-principal, a session
    without `tokenVersion`, and a run whose identity is for another team.
23. Dispatch passthrough: `complete` → `success: true` with `content[0].text`;
    `isError` → `success: false` with the structured error verbatim and the
    `POLICY_DENIED` sentence; transport failure sentence; a UOA identity
    refusal classified `requester_identity`.
24. Dispatch headers: `agentToolCallHeaders` called with the run's person,
    the row's original name, the canonical arguments and the provider
    tool-call id; a missing tool-call id refuses before the network.
25. MRTR: `input_required` (approval) writes the request row with the shapes
    in approvals.md, posts the card, parks the run with a checkpoint, and
    answers the model the approval sentence; `confirm` sets
    `requiredApproverUserId` = the person and the 14-minute expiry; a
    redelivered job finds the same request.
26. Continuation: the prepared call runs before any model turn; the proof is
    consumed once; the call is signed as `approverIdentity` with the
    continuation run's id and `approval:<id>`; approved → `inputResponses`
    accept; rejected → `approved: false` sent and the rejection sentence;
    declined confirm → nothing sent; a removed or changed row → `expired` with
    `tool_changed`; a second `input_required` → a fresh request.
27. `tool_catalog`: the `deep-crm` capability with eight groups in DeepCRM's
    order plus Long-running work; guides from the sync state with `mcp_crm_`
    names; `open`/`load` budgets unchanged; a `connected-apps` page never
    lists a DeepCRM row.
28. The routing block renders only with DeepCRM tools, names the person and
    team, and includes the approval and task lines only when a relevant tool
    is held.
29. The three task forwarders call `tasks/get|result|cancel` over the signed
    transport and are absent without any DeepCRM tool.
30. Disclosure: team scope on every result; the person's user scope only when
    a returned record is `users` or `private`; the private-conversation gate
    refuses a shared agent's DeepCRM read with lineage.
31. `deep-crm-tools-sweep`: unchanged etag → timestamps only; changed etag →
    projection and one alert per etag for added/reclassified explicit tools;
    unreachable → `unavailable`, projection kept, no alert; UOA refusing the
    sync identity → `needs_reauthorization`, one alert per `healthRevision`,
    the team skipped until Sync as me; a second replica skips the tick
    (`withSweepLock`).
32. The Designer's `agent_tool_access_set` with `toolRegistryEntryIds[]`
    and the grouped `agent_tool_access_inspect`; a standard row refused
    `TOOL_NOT_EXPLICIT`.

### Admin (wave 2C)

33. `ToolPicker` groups: a DeepCRM section per team; group counts; the mixed
    switch's `aria-checked`; pressing mixed turns the group on; search expands
    matching groups only; a non-owner's group switch moves standard rows only
    and says so.
34. `AgentToolsEditor` save split: batch PATCH for several explicit rows, the
    single PATCH for one, the generic PUT for standard rows; a failed PATCH
    leaves the PUT unsent and names the tools.
35. `readinessCopy` has words for every `crm.state` and throws on an unknown
    one (the DeepWater rule).
36. `ApprovalGate` viewer states for a DeepCRM request: may press, requester,
    member, not signed in, resolved variants.
37. `pnpm lint:translations` passes for the seven locales.

### Browser — `pnpm --filter @nessie/admin test:e2e:deepcrm-tools` (wave 3)

A pure fixture suite (`NESSIE_DEEPCRM_TOOLS_E2E_FIXTURE`, the `agent-triggers`
pattern: stubbed `ApiClient`, `?scenario=`, `data-ready`, 1280×800 and
390×844, shots under `e2e/screenshots/deepcrm-tools/<state>-<width>.png`,
`assertNoSidewaysScroll` on every shot):

38. `access-owner`: the Access tab with the DeepCRM section closed
    ("12/75 enabled"), opened, a group opened, a mixed group switch, an
    explicit row with its caption, a stale-grant row, Save with the two
    requests asserted in the posted payloads.
39. `access-member`: standard rows switchable, explicit rows disabled with
    the owner-only note once.
40. `access-readonly` and `access-pa`.
41. `access-not-set-up`: no section, the doorway row for an owner (link) and
    for a member (words).
42. `access-two-teams`: two sections titled with team names.
43. `app-ready`, `app-not-selected` (owner and member), `app-not-synced`,
    `app-needs-reauthorization`, `app-unavailable` ×2, the Agents tab with
    Choose tools, Refresh pressed with its in-flight and error lines.
44. `crm-settings-ready`, `crm-settings-not-synced`, the success line after
    save.
45. `approval-card`: pending for an admin, for the requester, for a member,
    not signed in; confirm variant; approved / rejected with note / expired /
    `tool_changed` / `team_off`; at 390 px the stacked buttons.
46. `tools-changed-live`: an `integration.product.updated` frame redraws the
    open section with a new tool and a removed one.

### Browser — `test:e2e:deepcrm-tools-real` (wave 3)

Real API, embedded worker and database on this worktree's free ports
(`NAV_E2E_API_PORT` / `NAV_E2E_ADMIN_PORT`; never adopts a running pair).
DeepCRM and UOA cannot be doubled on the wire (the pinned egress refuses
loopback and the sweep needs a UOA signer), so the suite seeds a synced
projection directly through `projectDeepCrmTeamTools` with the fixture
descriptors and drives:

47. the Access tab's real reads and writes — a group grant landing as policy
    keys and fingerprinted grants, the batch route's audit row, `enabled`
    parity with `isMcpRegistryRowExposed`;
48. the app page's five states over real enablement rows and the sync route
    refusing `DEEP_CRM_UNAVAILABLE` without an app key;
49. an approval card posted by a real parked run (the worker's dispatch seam
    `dispatchMcpTool` injected to answer `input_required`), pressed by an
    admin through the real resolve route, the continuation run executing the
    prepared call through the same seam with the approver's identity asserted
    on the injected call, and the model-visible result in the thread;
50. the fixture cannot prove a live DeepCRM answer; that is the production
    proof.

### Production proof — T47 (wave 3, manual, documented in `docs/testing/deepcrm-agent-tools.md`)

Against production DeepCRM, after wave 1 is deployed, on the one team whose
CRM is DeepCRM, by a person who is a member of it:

51. Sync as me on `/admin/apps/deep-crm` → `ready`, 75 tools, 8 groups.
52. In their Personal Assistant conversation: *"Read our DeepCRM workspace
    model."* → the run's tool log shows `mcp_crm_schema_get` succeeding; on
    the DeepCRM host, `audit_logs` holds a row with `actor_type = 'agent'`,
    `actor_id = <the PA's agent id>`, `on_behalf_of = <the person's UOA
    subject>`, `action = 'schema.view'`, `outcome = 'success'` — the proof
    that DeepCRM accepted the call as the agent acting for its person (a
    human context naming an agent is refused, so success is the proof).
53. As a member with a shared agent granted `crm_record_delete`: *"Delete the
    test record …"* → the approval card in the thread; an admin approves;
    the continuation lands; DeepCRM's `approval_requests` row is `consumed`
    with `resolver_uoa_user_id` = the admin's subject; the record is
    soft-deleted.
54. The same agent asked from a `ticket.work` run answers the `no_person`
    sentence and nothing reaches DeepCRM (no audit row).
55. A person signed in to another team: the `wrong_team` sentence.

## Standards updates

- **New `docs/standards/deepcrm.md`** — the rule in full: the tool set is
  DeepCRM's `tools/list` with `_meta` classes; one team switch; the sync
  identity and its health; per-tool and per-group grants through the existing
  writer with managed re-pinning; one person per call from
  `resolveDeepCrmPerson`; `input_required` as an approval card with the
  continuation signed as the presser; the `deep-crm` capability; the
  disclosure rule; the three task forwarders as the only Nessie-declared
  DeepCRM tools.
- `docs/standards/mcp-connectors.md` — the "DeepCRM endpoint" bullet gains
  the agent projection in two sentences and routes to `deepcrm.md`.
- `docs/standards/tool-categories.md` — a managed connector's groups come
  from the tool's own `_meta`, rendered as level-2 sections; still never a
  prefix.
- `docs/approval-gating-spec.md` — the `deepcrm.tool.continue` kind, its
  per-action approver predicate, and `approverIdentity` carried into the
  continuation run.
- `docs/standards/capability-health-alerts.md` — the DeepCRM sync health
  states and their exactly-once alerts; the Overview count.
- `docs/external-tool-integration.md` §2 — a "First-party CRM (DeepCRM)"
  paragraph beside DeepWater's.
- `docs/plans/2026-08-24-deepcrm-integration.md` — a banner naming the
  superseded sections and this plan.
- `CLAUDE.md` — the `test:e2e:deepcrm-tools` and `-real` suite entries.
- **`AGENTS.md`** routing line (new invariant):
  *"**DeepCRM — the team's CRM choice is the switch, the tools are DeepCRM's
  own, and every call acts for one person.** Agent tools are projected from
  DeepCRM's `tools/list` with its `_meta` classes, granted per tool or group
  through the one explicit-grant writer, signed as the person the run carries,
  and an `input_required` answer is an approval card whose continuation runs
  as the presser. Read [`docs/standards/deepcrm.md`](docs/standards/deepcrm.md)
  before writing code here."*

## Open questions

Each with the default this plan builds.

- **O1 — Unattended DeepCRM work with no person.** A ticket wake, a document
  review or an event fire has no person, so it has no DeepCRM tools. A
  standing "act for <person>" authorization (the machine-access card shape)
  would let a board-driven agent update deals. *Default:* refuse with the
  `no_person` sentence; a schedule set up by a person covers the recurring
  case.
- **O2 — Personal Assistant presence.** A presence answering somebody who is
  not its principal refuses (`person_mismatch`). Acting for the poster would
  be honest to DeepCRM but contradicts "a presence acts as its principal".
  *Default:* refuse; the sentence points them to their own assistant.
- **O3 — Role-dependent attribute visibility in disclosure.** An admin's
  question can put a restricted attribute's value into a room reply; the
  result shape does not say which values were role-gated. *Default:* team
  scope plus the person's scope only for non-team-visible records; a
  DeepCRM follow-up to add `_meta["live.deepcrm/sensitivity_max"]` to results
  is filed with wave 1's owner, after which the worker stamps the person's
  scope whenever it is `confidential` or `restricted`.
- **O4 — Single-owner teams and owner-only approvals.** DeepCRM's
  `approver_must_differ` makes `crm_record_erase` and suppression removal
  impossible for a team with one owner, and its own `notes_compliance` says
  the opposite. *Default:* keep the code; the card says who may approve;
  DeepCRM decides separately.
- **O5 — Check access.** DeepCRM has no account row, so Check access has no
  step for it. *Default:* the Access tab's summary line names the person the
  agent would act for and the refusal, if any, for the current viewer; a
  Check access step is a later addition.
- **O6 — Expiry wake.** When a Nessie approval expires, the parked run resumes
  with the expiry sentence (as `tool.invoke` expiry does). Whether an
  unattended run should instead end quietly is left to the existing behaviour.
- **O7 — Sweep cadence.** Six hours, self-gated on DeepCRM's build etag, is a
  guess between "every deploy" and "never". *Default:* six hours,
  `NESSIE_DEEPCRM_TOOLS_SYNC_INTERVAL_MS` to tune, Refresh for anyone in a
  hurry.
