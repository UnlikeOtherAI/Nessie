# UOA resource-reader cutover inventory

This review records the identity-authority reader changes across browser-cloud,
dashboard, MCP, model subscriptions, knowledge and agent visibility. Bound
organizations resolve current human membership and role through the canonical
runtime/UOA authority. Persisted references remain product attribution and
actual Nessie grants; unbound installs retain their documented local identity
path. A null live display name is unavailable, not a cue to reuse a local
profile copy.

## Package coverage

| Area | Current behavior | Classification |
| --- | --- | --- |
| Browser cloud | Session, login, cookie and private-home operations verify the exact selected team with current runtime authority; UOA reads are prepared before transactions and rechecked inside them. | Browser account/session rows and user/team/project/channel shares remain Nessie-owned. The local `OrganizationMember` read in `connection-directory.ts` is only reached for a runtime `local` entitlement. |
| Dashboard | Actor standing, dashboard membership and attachment visibility use live UOA authority for bound tenants and the exact project/team boundary. Reused entitlements must match organization, reader and selected team; configured UOA cannot fall back to local rows in an unbound tenant. | Dashboard records, project/channel grants and private-agent custody remain product-owned. |
| MCP manage | User access takes current selected-team identity; bound role/team membership comes from UOA while projects/channels remain actual Nessie grants. App-connect and recovery paths carry admitted or explicitly stored identity. A recovery offer skips only explicit denial; unavailable or unexpected authority errors propagate to retry. Bound DeepCRM notices enumerate current org administrators intersected with the exact team via `listNotificationOrganizationAdmins`. | MCP installations, credentials, tool grants and product scope grants remain local. Unbound local organization/team membership remains supported only when UOA is not configured. A missing bound request identity fails closed. |
| Model subscriptions | Subscription reads and spend/credential admission check current owner standing through runtime; API callers supply request identity and server-owned workers use the explicit stored-identity mode. | Subscription ownership, credential pointers and agent grants are product data, not UOA membership copies. |
| Knowledge | Human spreadsheet version/journal identity is a stable author reference with nullable live display; default version comments no longer persist the author's display name. Bound space user grants require a frozen per-operation exact-team validator: the caller prepares the canonical UOA roster before the write transaction and the validator consumes/rechecks it inside that transaction. Knowledge performs no UOA request under locks and never impersonates each recipient. | Page/space/project/channel grants and agent names remain product-owned. `space-viewer.ts` already obtains the `uoaMembershipVerified` flag only from canonical live entitlements and keeps the local membership branch separate. |
| Agent visibility | `buildOwnedAgentWhere` no longer depends on the removed membership relation. Bound callers must supply verified-live provenance; local visibility requires an active same-org member in an unbound organization. API list/page/detail and create/update/avatar/bind responses hydrate owner state and name from the current selected-team roster after writes complete. | `api/src/services/private-agent-conversations.ts` derives the flag from `resolveLiveEntitlementDecision` and separately verifies the selected team. Private-agent ownership and product agent access remain intact. |
| API identity projections | `/me`, message list/activity, knowledge anchor labels, user-directory reads, DM recipients, agent owners and selected-team project membership use live UOA data or stable principal references; local profile/membership branches stay separate. Human roster reads pass the admitted actor and identity; background operations must opt into stored identity explicitly. | Remaining direct profile projections to migrate or classify include `services/calls.ts`, `routes/browser-cloud-agent.ts`, `routes/board-sources/connections.ts`, `routes/voice-call-record.ts`, `routes/voice.ts`, `services/agent-funding-presentation.ts`, `services/agent-cards.ts`, `services/alerts.ts`, and the Comms contact/message/overview readers. Membership consumers needing a verified local guard or live owner include `services/users.ts`, `services/people-roster.ts`, `services/channels.ts`, `services/push-attention.ts` and `services/push-surface-presence.ts`. |
| Spreadsheet MCP | Version authors are stable IDs with nullable live display; API composition binds `resolveHumanAuthorNames` to the current actor and owning team. `actorFor` uses the current actor's live selected-team label and does not read persisted profile fields. | Worker composition must bind the required `resolveHumanAuthorNames` capability for `sheet_versions`; null is the expected result when an author no longer belongs to the selected team. |
| User alerts | API list, summary and read predicates receive a canonical current authority and server-derived selected-team project/task-set IDs. Bound organization/project budget notices retain their distinct owner audience; project and task-set alerts are narrowed to current owned team scope. | The worker delivery/badge adapters still need to pass the exported `teamProductScopes` capability for their current background audience. |

## Caller handoffs and remaining acceptance

The changed contracts are caller-facing: APIs must pass the admitted
`uoaIdentity` to MCP, dashboard, browser-cloud and model-subscription reads;
the live roster readers in `channel-directory.ts`, `channel-mention-audience.ts`,
`channels.ts`, `message-create.ts`, `project-reads.ts`, `projects.ts`,
`users-directory.ts` and `private-mailbox-transfer.ts` also require the current
actor and identity. Workers must pass request identity for user-driven
operations and use stored identity only for server-owned work; readers opt into
stored identity with `allowStoredIdentity: true`, and a local user ID is never
that opt-in. API/admin work owns live profile hydration
for nullable spreadsheet and project labels. Spreadsheet `sheet_versions`
requires a request-scoped `resolveHumanAuthorNames` capability on
`SheetToolContext`; API and worker compositions bind it to the current
actor and exact owning team rather than storing request identity on the shared
spreadsheet service. Without a live reader, history returns a null name and
does not fall back to durable profile fields. Worker run/browser-cloud callers
carry identity and prepared authority through their existing lock boundaries.
The knowledge-spaces API caller must prepare and pass the immutable member
validator for bound create/update operations with nonempty `memberUserIds`; the
worker's current space creation path has no user grants. A validator is per
operation and may not be stored on the shared provider.

The reader tranche does not remove legacy membership projection rows. API
writers still requiring explicit bound/local guards include principal
materialization (`team-principal.ts`, `team-context.ts`), role reconciliation
(`uoa-roles.ts`), local membership management (`local-organization-membership.ts`),
user membership creation (`users.ts`), team seeding (`routes/teams.ts`) and
project grants (`routes/projects.ts`, where genuine project grants must remain
separate from anchor projections). `db/seed.ts` is local bootstrap. Final
projection cleanup and write guards remain a separate migration after all API,
worker and browser consumers have cut over. Historical user-authored channel
titles are product content and are not identity fallback data. A real bound
executor integration fixture with distinct external organization/team IDs,
live roster membership, ignored stale local projections and cross-team denial
is still required before A01 is complete.

Focused verification uses the existing Turbo tasks: `test:identity-readers-delivery`
on MCP-manage, `test:browser-control` on browser-cloud/runtime/worker, package
`test` on dashboard, knowledge and db, and `test:model-discovery` on
model-subscriptions. PostgreSQL suites require an exported dedicated
`DATABASE_URL`; package tests are not run directly outside Turbo.
