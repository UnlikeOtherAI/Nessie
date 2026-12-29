# Client Profiles & Native CRM Schemas

**Scope:** DeepCRM-backed Clients records (people, businesses, locations, affiliations, hours, observations, custom objects), fields, lifecycle stages, timeline, automatic provisioning, soft delete/restore, exact create attempts, bulk upsert, MCP. HubSpot historical refs refuse access ([hubspot-sync.md](../hubspot-sync.md)). Follow-ups: [client-next-steps.md](client-next-steps.md). Watches: [crm-record-watches.md](crm-record-watches.md).
**Gate:** Provider contract tests, PostgreSQL route/service tests, `pnpm --filter @nessie/admin test:e2e:crm-records` (mocked HTTP, local headless); [testing guide](../testing/clients-crm-records.md).

## Invariants

- **DeepCRM is sole authority:** Definitions and values live only in DeepCRM (`CommsCrmCreateAttempt` holds metadata only). People = configured customer object; businesses = `company`; `primary_attribute` names display field (missing/archived refuses visibly; reads never apply templates). Business routes use local team IDs; contacts also resolve unambiguous UOA-external team URLs.
- **Team & identity fencing:** Selected team is boundary (optional filter must match; Add business has no team selector). Keys/drafts/writes fence on `(identity, team, authority/revision, object, record)`; self-write exceptions retain prior-revision read while refetching and omit revision from form write-result fence. CRM people ≠ UOA identities.
- **One field renderer, autosave existing:** `CrmRecordFields` serves `CreateCrmRecordForm` & `CrmRecordForm` (no raw JSON editor/remote schema fetch; unsupported/malformed/derived/redacted stay read-only; composite edits keep siblings; required fields cannot clear). Existing records have no Save button: select/bool/ref save immediately; text/composite save on blur/Enter/rest, PATCHing changed keys with `expected_version` + schema version. Refusals revert (long text keeps draft for Retry); concurrent edit reloads with `"Updated by someone else just now"`.
- **Human write security:** Human + CSRF + live team entitlement + authority revision + schema fingerprint required. Successful writes bump authority revision (invalidating summary caches across replicas). Audit logs actor, team, provider, object kind, changed keys — never values. Mutations never auto-retry.
- **Custom fields (`/comms/fields/:kind`):** Keys, types, multiplicity immutable; system/mapped identity definitions protected. Label/description edits leave choices intact; option edits keep metadata and archive (never delete) removed options. Plain text has no separate textarea type. Archiving hides field, keeps values. Requires UOA-aware team CRM admin.
- **Confirmations vs policy approvals:** DeepCRM `confirm` seals encrypted continuation pinned to `(human, tenant, local team, kind, authority, schema)` expiring in **14 min** (replay uses frozen args + MRTR answer + fresh UOA delegation). Native `approval` elicitation is **unsupported in human UI** (`approval_required` discards `requestState`; 0 writes; resolve in CRM).
- **Name search & primary redaction:** Queries explicit scalar text or `personal_name` primary attribute with native `contains` (unsupported types refuse; no full-text index). Primary-redacted records project native ID as label (`display_name` cannot leak it). Picker masks cached labels and fences catalog revisions.
- **No setup UI & error classification:** `/comms/crm-settings` redirects to `/admin/apps/deep-crm`; old profile-model bookmarks redirect to Contacts. Schema and record reads share DeepCRM payload classifier (denial, missing object, unknown upstream). Directory errors distinguish unconfigured type, incompatible schema, conflict (`fields.memberErrors`); failed empty read never claims zero records.

## Owning surfaces & routes

| Surface / Route | Contract |
| --- | --- |
| `/comms/businesses`, `/comms/locations` | Standalone menu items; Inbox/Contacts collapsible. Routes + Back targets: `admin/src/navigation/clients-surfaces.ts`. |
| `/comms/objects/:provider/:teamId/:objectId` | Generic directory; URL-backed `state=active\|deleted`. |
| `/comms/records/:provider/:teamId/:objectId/:recordId` | Generic detail (mapped person object renders person page parts). |
| `/comms/fields/:kind` | Native custom field definitions & record types doorway. |
| `/api/v1/comms/crm-records/:kind/:provider/:localTeamId` | Sub-routes: `schema`, `records`, `fields`, `continue`, `revisions`, `records/bulk-upsert`, `records/bulk-upsert/:taskId`, `/delete`, `/restore`. Schemas: `packages/schemas/src/comms-crm-records.ts`; services: `api/src/services/comms/crm-records`. |

- **Relationships UI:** Bounded labelled picker; canonical `source → relationship → target`; URL keeps relation ID + direction (self-links mark this end; colliding labels add cardinality + field/inverse labels). Association denial hides mutations; unlink keeps record.
- A record picker reads one team's directory. A failed or absent scope in a successful HTTP response offers Retry with the same search and hides rows and paging. Retry does not choose a record or write a link. A ready scope with no results shows the empty state.
- **Profile roles:** Map person, business, location, affiliation, address, financial observation, social profile to upstream IDs (refs only). Without profile mapping, link picker uses team's configured customer object.

## The person page

- `/comms/customers/:provider/:teamId/:recordId`: tile (contact or record key), `"Reached through {n} channels · last active {time}"` or `"No conversations linked yet"`. Add contacts / Contacts plus / Create a person open this page.
- **Tabs:** **Overview** (default; `entry=note` opens Timeline editor), **Timeline** (`crm_record_timeline` `hops: 0`, activity/note kinds only; `crm_note_add`/`crm_activity_log` never send mail; idempotency key + 14m confirmation), **Details** (record form, **Emails and numbers** from `GET /api/v1/comms/contact-assignments`, **Languages**, newsletter), **Follow-ups** ([client-next-steps.md](client-next-steps.md)), **Relationships**, plus **Conversations** & **History** (once linked) and **Affiliations** (when mapped; current/upcoming/past, partial reads stated).
- Addresses/numbers assign individually to person or business (business-only allowed); CRM Affiliations are separate. Business/location keep reverse **Linked emails and numbers** with View contact. Second linked contact flagged as possible duplicate.

## Structure, affiliations, hours & observations

- **Parents & employer:** Legal business parent & physical location parent = M:1; owned-by / operated-by = M:N. `person_works_at` editable in Relationships without profile setup (`nativeRelationWritable`; company protected in form; unlink existing before linking another). Traversal caps: **20 levels, 500 nodes, 20 pages** (fails closed; cooperative).
- **Affiliations:** 1 person + business/location, role/title, optional start/end dates, preference. End sets end date (keeps record/links). Name defaults to person's name (label edit never renames person). Required person/last target cannot unlink. Agent create refuses exact current person-business duplicate; manual UI allows concurrent distinct roles.
- **Hours & observations:** Hours store IANA zone, weekday intervals, unknown/closed/24h, overnight offsets, dated full-local-day exceptions (no overlaps/bad dates/zones; zone change keeps wall times; no open-now inference). Observations store metric, exact decimal amount/currency, period, date, source, reported/estimated basis (zero ≠ absent; entity+metric immutable; turnover explicitly selects one row).

## Advanced profile definitions

- Machine-only setup API proposes objects/fields/relations/presentation (explicit approval; never overwrites conflicts or deletes objects with records). Persists actor-bound steps, fingerprints, receipts, continuations; re-reads each step; stops on expiry/revocation/drift/approval/unknown outcome (no auto rollback/blind retry). Reference definitions create backing relation atomically.

### Standard record types are installed automatically

- Clients adds `nessie_location`, affiliations, addresses, financial observations, social profiles (`profile-definitions.ts`) on first Clients read by a team CRM admin (`GET /api/v1/comms/crm-authorities`, role directory, profile catalog read — NOT products list) via `createCrmProfileProvisioning().ensure`.
- Additive only: reuses by key, keeps mappings, skips conflicts, idempotency keys, live readback, audits `comms.crm.model_installed` (`automatic: true`).
- Gate: direct human passing `canConfigureTeamCrm` only (skips members, agent runs, HubSpot, manual setup; never answers confirmations/approvals).
- `profileSetup.automatic` logs model version, time, outcome (`complete`, `partial`, `conflict`, `approval_required`, `refused`, `failed`). Retries: **10 min** (`failed`), **6 h** (`conflict`/`approval_required`/`refused`), next read (`partial` after **25 s** budget). Marker write never bumps authority revision.

## Lifecycle stages

- Contacts dropdown + **Edit those lifecycle stages** (CRM admins; inline name, icon default signpost, OS colour swatch, Remove; autosaves full list with authority + schema versions; empty/unnamed held; inline confirmation; Close only). Stage keys stable on rename; removal archives in DeepCRM.
- Contacts → **People** owns lifecycle children (collapsed by default, keeps old Records fold cookie): `/comms/customers?view=people&stage=<key>&team=<team>`.
- The People link opens the directory. Its arrow opens a separate branch on web, iOS and Android. The branch explains when records are not set up, a team must be selected, or there are no stage definitions. Keep every defined stage reachable even with zero or pending counts. Only attach counts for the same team.
- `GET /api/v1/comms/overview/stages` returns definitions/styles only (no counts; Dashboard & expanded People fetch counts separately; folded branches fire no reads). Inbox counts = open conversations.
- **60 s** coalesced memory caches keyed by `(viewer, team, org, authority, revision)` (rechecks visible authority; nothing in reload snapshot). Typed `unavailable` preserves cached definitions; background failure shows Retry outside scroll area; 401/403/404 hides old choices without Retry.

## Agent and public MCP adapters

- **Internal tools:** `clients_crm_read`, `clients_crm_record_write`, `clients_crm_schema_write` call canonical Clients services (preserves typed Hours presentation; native `crm_attribute_define` alone omits it). Schema writes need frozen per-call approval + CRM admin; record writes keep policy, revisions, disclosure guards. Reads stamp `user:<person>`.
- **Carried scheduled reads (`clients_crm_read`):** `safe`, no live person (keeps grant). Scheduled run reads as private trigger owner (`clientsReadPerson`; refuses team-wide schedule). `carriedClientsReader` admits only active scheduled/interval trigger of this agent into this thread, matching launch origin, channel row, and `config.carriedAuthority` digest (`trigger-carried-authority.ts`, set on owner's live request).
- **Carried read revocation:** Fresh UOA check every call; refusal returns `CLIENTS_CARRIED_PERSON_REFUSED` → worker fails once as requester-identity refusal, moves trigger to `needs_reauthorization` + 1 health alert (`readClientsAsPerson`). Reads stamp `user:<person>`; customer/untrusted wakes excluded; writes still require live person.
- **Write release guard:** `runClientsManagementTool` runs `assertRunWriteReleasable` ([requester-authority.md](disclosure-boundaries/requester-authority.md)) before team-read writes (CRM record/schema/profile, outreach/template, email settings, `clients_workspace_change`): sources must be team-readable or readable now by live requester (another person's/unjoined room/replay/delegated child refuse). Audits `disclosure.write_release`.
- **Advanced profile tools:** `clients_crm_profile_read`, `clients_crm_profile_write`; public `nessie_clients_crm_profile_status_get`, `profile_review`, `profile_install`, `profile_mapping_update`, `profile_advance` (binds proposal hash + revisions; human-device-grant `profile_advance` accepts reviewed native confirmation; internal PA cannot self-confirm).
- **Create attempts (`CommsCrmCreateAttempt`):** Public `nessie_clients_crm_record_create` requires caller UUID `record.idempotencyKey` (browser persists exact body pre-dispatch; blocked local draft write keeps values editable and blocks dispatch; Add contacts → By hand shows Retry while uncertain, ignoring list-choice validation). Internal creates reject model keys; worker seals args in `RunToolEffect.argumentsHash` and API uses effect row id.
- **Attempt replay & reconciliation:** Metadata only (principal/team, input hash, anchor, state, native record id, temporary encrypted confirmation intent). Completed reads original record; pending replays within **23 h** (inside 24 h DeepCRM contract); network miss gets 1 reconciliation; drop gets ≤1 retry. Cache-only revision drift tolerated; actual authority/schema change refuses.
- **Release & confirmation cleanup:** Only explicit `error.details.createAttemptState: "not_applied"` releases frozen body. Pre-Confirm marks attempt for reconciliation (lost Confirm retries original create body/key first). Pending token cleared on finish or **60 s** cluster-locked sweep after 14 m expiry.
- **Hours staging:** Presentation staged until native success; equality uses canonical JSON keys; lost response after committed native Hours definition finishes presentation only if stored field matches every contract property.

### Soft deletion and restoration

- Active/deleted share directory & detail (People Deleted action; `state=active|deleted`; deleted read-only with Restore, no erase).
- API: `recordState=active|deleted`, `includeDeleted=true`. DeepCRM: `crm_records_query.record_state`, `crm_record_get.include_deleted`; deleted rows return `deleted_at` → `deletedAt`. Cursors bind record state.
- `/delete` (`expected_version`) & `/restore` (`{ id }`): confirmation, authority/schema/record revisions, exact UUID, fresh UOA delegation. Continuations & browser recovery keys bind `authorityBinding` (value-free config fingerprint incl. external org/team). Lost response freezes mutations and offers `includeDeleted=true` read (never resends); storage failure blocks dispatch.

### Write revisions & bulk upsert

- `GET …/revisions` / `nessie_clients_crm_revisions_get`: `authorityVersion`, `schemaVersion`, team/provider/object/authority IDs only.
- `POST …/records/bulk-upsert` / `nessie_clients_crm_records_bulk_upsert`: **1–10,000 rows** (≤**8 MiB**) via `crm_records_bulk_assert` on one unique, writable, single-value `matchField` (1 revision bump). Direct human only (agent → `CRM_UNAUTHORIZED`, HubSpot → `CRM_BULK_UNSUPPORTED`). Validates all rows pre-send (first error names `rowIndex`). No references (`CRM_BULK_REFERENCE_UNSUPPORTED`). UUID `idempotencyKey` replays same task (changed body → `CRM_BULK_ATTEMPT_CHANGED`). Audits `comms.crm.records_bulk_upserted` (no values).
- `GET …/records/bulk-upsert/:taskId` / `nessie_clients_crm_records_bulk_status_get`: `tasks/get` + `tasks/result` as same human; created/updated/`failedCount` + ≤**500** failed rows. Foreign team → `CRM_TASK_NOT_FOUND`.

## MCP Tools

| Tool | Scope | Contract |
| --- | --- | --- |
| `nessie_clients_crm_record_list` | `clients_read` | Active default; `recordState: "deleted"` for deleted. |
| `nessie_clients_crm_record_get` | `clients_read` | Record + revisions; `includeDeleted: true` for deleted/reconcile. |
| `nessie_clients_crm_record_create` | `clients_write` | Requires UUID `record.idempotencyKey`. |
| `nessie_clients_crm_record_delete` / `restore` | `clients_write` | Soft-delete/restore (`confirmed: true` + revisions). |
| `nessie_clients_crm_revisions_get` | `clients_read` | `authorityVersion` + `schemaVersion` only. |
| `nessie_clients_crm_records_bulk_upsert` | `clients_write` | 1–10,000 rows on unique `matchField` (direct human, no refs). |
| `nessie_clients_crm_records_bulk_status_get` | `clients_read` | Bulk counts + ≤500 failed rows. |
| `nessie_clients_crm_record_confirm` | `clients_write` | Sealed native record confirmation only. |
| `nessie_clients_crm_object_confirm` / `relation_confirm` / `journal_confirm` | `clients_write` | Distinct sealed continuation families. |
| `nessie_clients_crm_decision_list` / `get` / `answer` | `clients_read`/`write` | `deepcrm.tool.continue` via canonical approval service (exact person confirm, different admin/owner approval). |
| `nessie_clients_crm_profile_status_get` / `profile_review` / `profile_install` / `profile_mapping_update` / `profile_advance` | `clients_read`/`write` | Machine-only profile setup; binds reviewed proposal hash. |
