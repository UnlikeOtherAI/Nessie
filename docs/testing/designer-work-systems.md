# Designer work-system discovery

`inspectDesignerWorkSystems` in `@nessie/team-admin` is the read-only work-system
inventory consumed by the conversational Designer's discovery tool. The worker
supplies the live requesting member and records a user disclosure scope before
returning the inspection. Personal connection facts and private run-derived
ticket counts must never become an unrestricted shared-room answer.

Projects come from the same entitlement reader as the project directory, with
an optional explicit project filter. Discovery does not silently narrow itself
to the conversation's project. Boards use `readExistingBoards`; the normal UI's
`listBoards` wraps that reader with its historical lazy default-board creation.
Inspecting a project without a board creates nothing.

The inventory returns names and identifiers for accessible projects, boards and
board sources, plus the requester's own native ticket connections. It omits
ticket text, provider container configuration, external account identifiers,
raw health details, credential references, scopes, tokens and webhook secrets.
Unarchived ticket counts obey board ownership and the same producing-run
disclosure predicate as the board UI. Each count is a lower bound when
`ticketCountLimited` is true; that fact must accompany any presented count.

The response is bounded to ten projects, six boards per project, twelve sources
per project, twenty owned connections and one hundred producing-run groups per
board. Corresponding truncation flags describe incomplete discovery. Naming a
project explicitly selects that project before pagination without widening
access. Existing project/source readers remain the detailed inspection doors.

Provider capabilities come from this deployment's registered native board
adapters. `supportsWriteback` describes the adapter; a source's `writeMode`
describes its saved configuration. Neither verifies the selected credential's
current write permission. A stored webhook registration is `webhookConfigured`,
while external delivery remains `unverified`. No discovery path calls a vendor,
probes credentials, registers a subscription, imports tickets or installs apps.

`packages/team-admin/test/designer-work-systems.test.ts` covers dynamic adapter
registration, no provider calls, no lazy board creation, cross-organisation
board refusal, project entitlement, connection redaction, source configuration
versus readiness, private-run and provenance-filtered ticket counts, live access
changes, and bounded results. Run through Turbo with an exported `DATABASE_URL`
against a migrated disposable test database:

```powershell
$env:DATABASE_URL = '<disposable database URL>'
pnpm exec turbo run test --filter=@nessie/team-admin --concurrency=2
```
