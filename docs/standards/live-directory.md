# Live directory rows

Admin shell uses `/api/v1/messaging/activity` WS; structural scope match ignores JSON/jsonb key order, entitlement checked pre-delivery. Agent display name = `name` (never conversation `title`).

## Agent records

- PG triggers (HTTP/worker/imports/provisioning) on insert, name/visibility/owner/team change, soft delete, product grant → `directory.updated` (`kind: agent`, id only). Owning team lane; teamless system agent hints each human team. No rollback/no-op emit. `agent.updated` keeps subresource refresh.
- QueryClient coalesces → `GET /api/v1/agents/:agentId` (list's entitlement predicate, selected team). Patches visible + system-inclusive catalogues + mounted details (system agents excluded from pickers); menu projection & identity dir derive from them. Refusal removes row; retired team responses (incl. late refusals) dropped.
- Loaded tasks/boards/tickets/epics repair assignee/owner labels (pending snapshots settle first; IDs/bodies intact; missing person = unknown). Nav cards hold no profile fields; private worker rename keeps public delegated-owner identity.
- Event during fetch queues 1 more read. Server-filtered Agents pages invalidate separately (bounded keyset); never invalidate whole catalogue.
- Shared agent rename writer updates Docs home caption same tx + emits id-only `knowledge-space` hint (Finder/Tree/Latest/Recent/Get Info incl. explicit home members w/o agent read). No-ops quiet.

## Channel and project records

- PG publisher emits `directory.updated` (`kind: channel|project`, id only) on insert, rename, archive/delete, project/team move, grant change (transfers hint old + new team). Reads `/api/v1/messaging/channels/:id` or `/api/v1/tasks/projects/:id`.
- Replaces/inserts menu row once; inaccessible/archived removed from ordinary menu (open archived channel keeps state). Protected-room admin read creates no membership/menu entry. Clients & dashboard rooms excluded from Channels list. Project rename patches breadcrumbs; only mounted project-directory pages refetch. Project record includes `teamId` to patch `projectIds`.

## Documents records

- PG triggers on spaces, page/folder metadata, space membership, page shares, new doc/file versions, published version changes, changed autosaves (new version id even at same version number; unchanged autosaves + open-version marker quiet) → id-only `directory.updated`. Team from owner agent or non-root project (`knowledgeSpaceInTeamWhere`); cross-team transfer hints both.
- Bridge coalesces → `GET /api/v1/knowledge/directory/pages/:id` or `spaces/:id` (summary/root row only; selected-team, space/share, version-source checks; no full tree/catalogue reload).
- Changed latest-version id, published-version id, or published-only projection invalidates body + history (open reloads; inactive stale); metadata-only keeps body & editor.
- Repairs Finder trees, parent child ids, project Docs, space/root rows, Get Info titles/locations, project Recent, Latest/Shared with me, standalone doc windows + browser titles. Direct page share never enters space tree; move removes old + updates new; refusal/delete removes row; retired team dropped.
- Ephemeral non-durable lane (no disconnect replay; fresh route reads recover). External providers covered only when sync enters native tables. Space/folder access changes recheck loaded page IDs only; space/folder refusal never erases independently shared page's open body (only exact page refusal does).

## Clients metadata

- DB triggers on `nessie_realtime` for contact lists, connected mailboxes, Google mail accounts, shared endpoints (email/Meta/SMS/website chat), CRM stage definitions → `directory.updated` (kind + id; mail accounts include source; label/status/team/owner only, not cursors/leases/last-check). Moves hint old + new audience; stages use stable team config key. Private mailbox = user lane; team-bound personal account = owner+team conjunction (ephemeral only; replay ledger lacks conjunction); shared = team lane. No creds/names.
- Exact presenters check live team membership (list/endpoint), owner/shared-mail entitlement (mail), or authority + reader provider creds w/o customer records (stages). Removed/inaccessible deleted; stage authority loss retires chips/choices (transient outages keep last valid labels). Waits for pending bootstrap; coalesces; retired team dropped; reconnect bootstraps mounted collections once (never invalidated by per-row hints). Contact-list polling removed; saving view uses exact reader.
- DeepCRM schema (pending producer): Nessie edits bump revision + emit hint; no inbound webhook producer yet. Contract from `UnlikeOtherAI/deepcrm.live` (`packages/schema-engine/src/schema/mutate.ts`, `api/src/services/schema.ts`, `api/src/mcp/tools/schema.ts`, `docs/spec/events.md` signed `schema.changed`, `worker/src/deliver/targets/webhook.ts`): validate org/team authority, dedupe revisions, bump revision only (no schema/profile on WS, no CRM record reads). HubSpot is agent connector only.
- Mailbox presenter authorizes account & optional admin **Add channel** choice independently (enrolling/removing endpoint hints mailbox; absent account grants no mail access). Stable tx timestamps coalesce bulk imports.

## People

- UOA signed `person.changed` (event id, subject, exact org/team refs): verifies raw bytes/timestamp/domain; maps local team; invalidates bounded in-memory display cache across replicas; publishes durable id-only person hint (idempotent retries). See [UOA directory events](uoa-directory-events.md).
- 1 subscriber per admitted team cache (incl. standalone doc windows) → `GET /api/v1/identity/users/by-subject/:subject` (original proof, selected team; subject-filtered, never full dir). New people get stable local subject ref only. Updates user list, loaded authors, selectors, live session (self); removed leave selectors (history keeps id + unavailable name). Avatar revisions refetch only that relay; filtered admin rosters re-read mounted pages; retired team dropped. Spreadsheet presence strip & cursor labels read live directory.
- Unbound local: `source: local` + local-person presenter (triggers exclude UOA principals/bound orgs).
- Gates: [focused gates](../testing/focused-gates.md#live-directory-rows). Controlled WS/HTTP != live webhook/native/prod proof. Pure exact-team UOA events are durable; PG NOTIFY hints are ephemeral.

## Identity authority integration

Inherits PR #1395 authority/ref changes; its reviewed cutover solely owns clearing UOA profile/hierarchy/membership copies. Deploy/configure webhook producer before promoting Nessie consumer.

## Spreadsheet human labels

- Journal/history keep stable author ids; live labels via API `organizationPersonNames` or worker `toolPersonReader` (context-free = null; agent names Nessie-owned; workbook caches hold no caller identity). Auto snapshot comments capture no actor label.
- Worker text-mention recipients: run's selected-team UOA roster + exact reader (+ room membership in private rooms; no removed UOA people via stale local rows; context-free machine gets no human dir; explicit recipient-id alerts unchanged; local mode requires selected team, excludes UOA-subject rows).
- Saving views & Docs writer hooks (rename/create/move/archive/space settings/uploads/transfers) revalidate via coalesced exact reader (delayed HTTP result yields IDs only; display failure doesn't fail write; body/version writes refresh content only; quota/transfer progress keep own reads).
- Stationary spreadsheet cursor tags remeasure on actor name/kind/color change.
- Project doc **Get Info → Sharing**: project membership = access boundary, live labels (null → unknown-person label, incl. viewer); person event repairs label w/o altering grant or reloading list; pending snapshots settle/cancel pre-read.
