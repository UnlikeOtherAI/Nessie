# DeepCRM — automatic team CRM

**Scope:** DeepCRM tool projection, automatic team binding, sync identity/sweep, per-tool/group grants, per-person signed calls, and `input_required` approval cards.
**Related:** [MCP connectors](mcp-connectors.md) · [tool categories](tool-categories.md) · [capability health alerts](capability-health-alerts.md) · [Clients CRM](clients-crm-records.md#standard-record-types-are-installed-automatically) · [authority cutover](uoa-authority-cutover.md) · [verification](../testing/deepcrm-agent-tools.md).

## Core invariants

1. **Zero hardcoded DeepCRM tools:** `deep-crm` manifest (`packages/mcp-manage/src/integration-plugin-manifests/deep-crm.ts`) sets `mcp.tools: []`, `toolBundleRef: null`. Team rows project live from DeepCRM `tools/list` (`mcp_crm_<rest>` namespace reserved against private connectors).
2. **Classification from `_meta` only:** `_meta["live.deepcrm/group"]` (`{ id, label, order }`, fallback *Other* order 999) and `_meta["live.deepcrm/access"]` (`standard` | `explicit`, missing/unreadable defaults to `explicit` — never auto-on). Never infer from name prefix (`deepCrmToolClass`, `deepCrmToolClassFromMetadata`).
3. **One CRM store, auto-bound:** `automaticallyConnectDeepCrm` binds the selected team's stable UOA org/team IDs with standard `person`/`name`/`emails`/`phones` mapping (first eligible owner/admin provisions schema & projects tools; members get binding only). Never copies UOA team names/profiles; never reinterprets legacy HubSpot authority IDs.
4. **One person per call (`resolveDeepCrmPerson`, `packages/runtime/src/deepcrm-mcp-identity.ts`):** Every call signs as the run's live human (`agentToolCallHeaders`: `X-Nessie-Context` with `sub`, `agentId`, `runId`, `toolCallId`, delegation `jti`, tool name, `args_sha256`, 120s TTL; `statelessMcp: true`, 20s timeout, instance `NESSIE_DEEPCRM_MCP_URL` + `DEEPCRM_MCP_APP_KEY`). Refusal order: `no_person` → `person_mismatch` → `not_signed_in` → `wrong_team`. Runs with no person receive zero DeepCRM tools.
5. **Approval cards stay profile-free at rest:** Persist stable requester/team refs with null labels; API projects live names via original viewer proof (outages hide decision buttons & offer Retry; never fall back to snapshots). Resolve prepares display labels before mutation/lock and reuses them if refs still match.

## Projection, sync & health

- **Single projector (`projectDeepCrmTeamTools`, `deepcrm-projection.ts`):** Runs inside caller tx under `deep-crm` product transition lock (`runWithProductTransitionLock`).
  - Refuses whole list on empty/unnamed/non-object/duplicate (`DEEP_CRM_TOOL_LIST_MALFORMED`), name >60 chars (`DEEP_CRM_TOOL_NAME_TOO_LONG`), missing identity (`DEEP_CRM_SYNC_IDENTITY_REQUIRED`), or wrong team (`DEEP_CRM_SYNC_IDENTITY_WRONG_TEAM`).
  - Sets listed rows `active`, **deletes** unlisted rows + prunes policy keys (`pruneAgentToolPolicyKeys`), re-pins allowed grants whose descriptor changed without changing class (`synchronizeMcpAgentGrant`, agent locks in ID order), deletes grants on class flip (`standard↔explicit`), auto-grants PA new explicit rows, and saves `DeepCrmSyncStateSchema` + guides (32 KiB cap, `crm_` → `mcp_crm_`) onto `ProductTeamEnablement.metadata`.
- **Sync route (`POST /api/v1/integrations/products/deep-crm/sync`, `{ adoptIdentity? }`):** Errors: `409 DEEP_CRM_NOT_TEAM_CRM`, `403 DEEP_CRM_SYNC_FORBIDDEN`, `503 DEEP_CRM_UNAVAILABLE`, `403 DEEPCRM_SIGN_IN_REQUIRED` (never 401). First projection always adopts caller as sync identity.
- **6h sweep (`worker/src/control/deepcrm-tools-sweep.ts`, `NESSIE_DEEPCRM_TOOLS_SYNC_INTERVAL_MS`):** Under `withSweepLock`, <=50 teams/tick, signs as stored sync identity, short-circuits on unchanged `toolListEtag`. Health transitions bump `healthRevision`: `deepcrm_unreachable` / `deployment_fault` / `malformed_list` → `unavailable` (no bell); UOA/team refusal → `needs_reauthorization` (skips team until Sync as me; agents still work as their own person).
- **Bell alerts (org owners, no push, `deepcrm-announce.ts`):** `deep_crm_tools_changed` (new explicit tools after initial setup → `/admin/apps/deep-crm?tab=agents`) and `deep_crm_sync_health` (`needs_reauthorization` → `/admin/apps/deep-crm`). Revalidated on read (`visibleUserAlertWhere`).
- **Live redraw:** Every authority/sync/health change publishes `integration.product.updated { productSlug: 'deep-crm', teamId }` on org lane; admin invalidates `DEEP_CRM_DEPENDENT_KEY_PREFIXES` (`facades/integrations/deep-crm-events.ts`).
- **Website chat CRM capture (`comms.website_chat.crm_capture`):** Signs strictly as widget's `crmIdentityUserId` (`humanToolCallHeaders`, `actor: "human"`); re-verifies UOA `/org/me` team standing before first call (no fallback on loss or `input_required`). `findByIdentity` inspects live field shape (`contains` for multi-value, `eq` for scalar) and exact-matches before linking.

## Grants, model UX & disclosure

- In Agent Access, a failed group change leaves successful grants in place.
  A later press sends only outstanding changes. Reopening the editor reads
  current tool verdicts, including stale grants, without resubmitting changes.

Web, iOS and Android open the agent’s tool switches and group counts from the current DeepCRM `enabled` verdict. A saved `true` cannot turn on a stale grant. The owner can grant it again directly. A refused grant returns to the last confirmed state, and explicit grants stay out of the ordinary agent update.

On the web, the local switch value lasts until the agent-tools read confirms it. A later catalogue update can turn the same switch off while Access stays open. Keep any newer press queued and never submit a grant in response to an update alone.

Filtering the tool list leaves the scope of each group switch unchanged. The web picker shows the full group count beside the switch. Collapsing a search result leaves the original list alone. Clearing the search restores each section and subgroup the reader had open.

When the writer identifies a retired DeepCRM entry, the open editor removes that registry ID from the group and future saves, even if a catalogue refresh still lists it. Retry only the remaining entries of that atomic batch. A missing builtin registry link or any other failure stops the save.

- **Group = UI fan-out, never a policy key:** `standard` = deny-mode (default on unless `toolPolicy[id] === false`, edited via agent PUT). `explicit` = allow-mode (requires `toolPolicy[id] === true` + fingerprinted `ToolGrant`, org-owner only via `PATCH /api/v1/integrations/mcp/tools/policy-targets/:agentId`, 1–100 rows atomic; `400 TOOL_EXPLICIT_POLICY_NOT_SUPPORTED` for standard row, `404 TOOL_REGISTRY_ENTRY_NOT_FOUND` for removed row; audit `agent.tool_policy.batch_set`).
- **Reads & surfaces:** `GET /api/v1/integrations/products/deep-crm/agent-tools?agentId=` (member-safe, `isMcpRegistryRowExposed` + `stale` flag), `GET /api/v1/integrations/products/deep-crm/tool-groups`, `GET /api/v1/comms/crm-authorities` + `PUT /api/v1/comms/crm-authorities/:teamId` (admin + CSRF, active team `me.context.teamId` only, refuses if record/list links exist). Designer uses `agent_tool_access_set` (`toolRegistryEntryId` or `toolRegistryEntryIds` 1–100).
- **Model catalog & tasks:** Exposed as `tool_catalog` capability `deep-crm` (never in `connected-apps`) + 3 built-in task tools (`mcp_crm_task_get`, `mcp_crm_task_result`, `mcp_crm_task_cancel`, absent from picker). Routing block (`execute/deepcrm-routing.ts`) shortcuts directly to held core IDs (`crm_schema_get`, `crm_records_query`, `crm_search`, `crm_record_get`, `crm_record_create`, `crm_record_update`, `crm_record_assert`). Unmetered (`connector_usage_events` cost 0).
- **Disclosure:** Stamps connector team scope; records with `visibility: users|private` also stamp acting person's `user:` scope (`deepCrmResultAudienceScopes`). Private-conversation write gate applies to `mcp_crm_*`. Shared-agent DMs use `clients_crm_*` (`prepareClientsManagementActor` + requester authority).

## `input_required` approvals (`deepcrm.tool.continue`)

| Aspect | Contract (`deepcrm-mrtr.ts`, `deepcrm-readiness.ts`, `approval-resume.ts`) |
|---|---|
| Creation | Both `approval` (23h TTL) and `confirm` (14m TTL, pinned to requester `requiredApproverUserId`) map to `ApprovalRequest` action `deepcrm.tool.continue`, deduped per `(run, toolCall)` + args hash. `requiredRole` from `_meta["live.deepcrm/required_role"]` (`owner` for unknown/erasure, `admin` fallback if absent, `null` for confirm). `resumeState.deepCrm` (incl. `requestState`) is server-only; sub-agents open no requests. |
| Who may press | Checked at resolve (`deepCrmApproverRefusal`): UOA sign-in for org (`403 DEEPCRM_SIGN_IN_REQUIRED`), confirm = requester only (`403 APPROVER_REQUIRED`), approval = never requester (`403 DEEPCRM_APPROVER_MUST_DIFFER`) + org role >= `requiredRole` (`403 DEEPCRM_APPROVER_ROLE_REQUIRED`). Bound approval audience resolved from live UOA roster (null org role excluded; team role never grants org authority; no network calls under locks). |
| Resume | Enqueues continuation with `actorContext.approval.approverIdentity` + prepared call `approval:<id>`. Worker consumes proof once (`consumeDeepCrmApprovalProof`), rechecks tool row (changed/gone → `expired` / `tool_changed`), and re-issues frozen call with `inputResponses` + `requestState` **signed as presser**. Declined confirmation sends nothing. |

## Code map

- **Schemas/projection/sync:** `packages/schemas/src/deepcrm.ts`, `packages/mcp-manage/src/deepcrm-*.ts`, `product-transition-lock.ts`, `agent-tool-policy-registry.ts`
- **Identity/API:** `packages/runtime/src/deepcrm-mcp-identity.ts`, `api/src/services/deepcrm-*.ts`, `api/src/routes/integrations/deep-crm.ts`, `api/src/services/approvals.ts`, `approval-resume.ts`
- **Worker/Admin:** `worker/src/run/deepcrm-*.ts`, `worker/src/control/deepcrm-tools-*.ts`, `website-chat-crm-*.ts`, `admin/src/components/features/deep-crm/`, `admin/src/facades/integrations/deep-crm-*.ts`
