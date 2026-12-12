# Private workers on shared tickets

A private worker's owner remains accountable for work on a shared ticket. Other
readers see the person's canonical UOA name with `★` and the work's finite
status. The accessible label says “Delegated”; pressing the identity opens its
localized explanation with keyboard, pointer or touch. This attribution never
authorizes another reader to open the
private agent or its conversation. Organization administrators receive the same
public projection; ownership is read live, without an admin exception.

The response boundary covers task list/detail/search/board and mutation responses,
task/board work, work-history actors, comment authors, and file-removal authors.
REST, MCP and worker ticket-tool adapters use the same shared actor projection.
The live reader applies the selected-team agent predicate; historical references
to an agent moved outside that team become unavailable rather than disclosing
its current name or private owner. Private agent, work,
thread and trigger references, configuration, goals and reminder text are absent
from public work records. The owner's existing detailed record and ordinary
shared-agent records remain available under their established read rules.
Persisted assignment, comment authors and audit events retain the real agent.
Public comments keep their intended content without generated signatures.
Owner assignee filters include private delegated assignments without making them
unassigned. Shared-agent filters and the stored assignment remain unchanged.

The existing bounded UOA identity directory resolves active profiles from stable
subject references. An unavailable or mismatched UOA session fails closed; a
removed person has a null name and no local-profile fallback. Names are never
persisted by this projection. Unbound local installations keep their own identity
authority.

## Remaining identity migration boundary

Existing `User.displayName`, email/avatar and local membership mirrors remain in
legacy schema and readers, including the ordinary task mapper and selectors.
This change does not claim to remove them. Bound installations need a separate
API-backed reader refactor and data migration to stable UOA references and
product-specific extensions, rather than compatibility profile copies. The
private actor attribution and the work-history human names touched here use the
canonical directory; no new durable profile or membership authority is added.

## Verification

All builds, tests, typechecks and browser evaluations ran on Windows Minis in
the isolated `kilomayo-cto-delegated` checkout. Database fixtures used the
disposable `nessie_cto_delegated_sol` database; no shared fixture data was changed.

- `pnpm exec turbo run test:ticket-display --filter=@nessie/team-admin --filter=@nessie/api --filter=@nessie/worker --concurrency=1 --output-logs=errors-only`: 38/38 tasks passed; 25/25 focused tests, none skipped. Coverage includes ordinary reader/org-admin redaction, owner/shared detail, selected-team references, comments/files, live ownership, strict public DTO serialization, UOA failure/removed profiles, assignee filters and worker-tool output.
- Team-admin, API and Admin typechecks passed. Targeted ESLint and translation lint passed, including all seven localized delegation labels and explanations.
- The Admin draft/filter/work-presentation tests passed 23/23. Restored untouched drafts preserve private assignment; explicitly selecting the displayed owner remains a deliberate human handoff.
- `node admin/e2e/task-dialog/delegated-run.mjs` passed at 1024×954 and 390×954 CSS pixels, DPR 2. It checks owner `★`, accessible delegation, keyboard/touch explanation, work/history/comment redaction, detailed owner work and no horizontal overflow. Editing a title sends PATCH without assignment fields and makes no `/assign` call.

The existing synthetic fixture preview remains at port 6457 on Minis, with
`/e2e/task-dialog/index.html?scenario=details&delegated=1`. The `card` scenario
shows a public work card; `details&work=active` retains an owner's detailed work.
Synthetic screenshots are durable local artifacts under
`.nessie/validation/screenshots/ticket-delegation/` and remote
`e2e/screenshots/ticket-delegation/`, outside version control. They contain no
customer screenshots or credentials. Production/merged acceptance belongs to
the integration and deployment checkpoint.
