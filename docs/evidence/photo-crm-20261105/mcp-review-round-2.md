# CRM MCP adversarial review — round 2

Base: coordinator integration through `15c76fd66e`, merged into this branch
without resetting its formatting commit. Reviewed and edited on Windows Minis,
5 November 2026. No heavy job ran in the reviewer worktree.

## Changes addressing round 1 and the live photo review

- Nine public adapters now cover client follow-up search/list/read/people/
  create/change and personal watch targets/read/save. They use the canonical
  Task and watch services, Clients scopes, selected human/team and existing
  reminder, ownership, revision and target checks. No customer message is sent.
- Five public advanced-profile adapters cover status/review/install/mapping/
  safe advance beside the existing catalogue. They retain the exact reviewed
  proposal hash, authority/schema versions and canonical administrator checks.
  Native continuation acceptance is excluded. No setup UI was restored.
- Eight internal management groups cover canonical CRM reads, record writes,
  typed schema changes, outreach batches/settings, message templates, personal
  watches, advanced profile reads and profile writes. The typed field writer
  also saves Nessie's Hours presentation, which a native JSON field definition
  alone does not do. Schema/profile writes use the existing per-call human
  approval; Send/Resume stays on its existing person-approved path.
- Internal admission rechecks the running invocation, raw human trigger,
  enabled registry entry and exact tool. It admits the person's own PA home,
  or a shared agent with an explicit grant in its bound, permitted project
  conversation. Fresh application-owned human authority supplies current roles
  and an under-lock receipt. Another home, customer wake, revoked registry or
  unavailable authority refuses.
- Complete nested action schemas come from the canonical Zod inputs at the
  worker catalogue boundary. The pinned `zod-to-json-schema` dependency is
  added only to the worker importer, using the existing lockfile package.
  No new runtime package dependency or handwritten second union was added.
  The focused test checks each group's descriptor against its activation budget.

## Remaining security acceptance

Canonical record DTOs omit native visibility markers. Their internal reads are
therefore conservatively requester-private. Round 2 keeps the existing source
guard and safely refuses a private-source CRM write; this is not yet a complete
PA photo-save flow. The current exact share exception is for `send_message`
only and cannot authorize CRM changes. Round 3 must add a separate exact-write
admission bound to the live request/run, human, selected team, authority/schema/
record revisions, operation, values and current source basis. Unknown or other
private authors must still refuse, including on retries. File-byte export is
outside that admission.

The coordinator's source-provenance repair and server-authored refusal receipt
are also queued for independent round 3 security review.

## Verification state

Source diff checks passed. `test:clients-management` is declared on schemas,
worker and API for Turbo with a migrated `DATABASE_URL`. It includes canonical
schema/refusal cases, multilingual wording, internal source and customer-wake
guards, actual public MCP SDK discovery/readback, live PA admission and existing
watch/follow-up database coverage. Native provider boundaries remain controlled
in those database tests. Typecheck, focused execution, lint and live Full Send
UI/MCP acceptance are pending coordinator verification; none is claimed here.

The owning UI surfaces remain Clients → Outreach/Templates, Tasks and each
record's fields and eye control. This change adds machine doorways to those
existing services and no new screen.

Coordinator execution found two fixture-contract errors: the registry seed
omitted its required overview, and a foreign-team assertion used a connection
whose tools do not accept a team selector. The corrected SDK fixture declares
two connected teams, supplies the ordinary selected team on calls and verifies
the canonical `TEAM_NOT_CONNECTED` refusal for the excluded team. No runtime
response fallback was added.
