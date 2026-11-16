# GitHub board sources

## Conversational issue triage

Export an isolated, migrated `DATABASE_URL`, `TZ=UTC` and the hosted test key ring.
Run `pnpm exec turbo run test:issue-triage --filter=@nessie/worker
--filter=@nessie/team-admin --filter=@nessie/schemas --filter=@nessie/api
--filter=@nessie/runtime --filter=@nessie/db --concurrency=1` for real CTO direct-chat setup, own-agent/team refusals,
missing grants, a second responder, durable dispatch, backlog exclusion,
duplicate deliveries, source removal, migration contracts and confined tools.
The gate also covers source removal without a webhook and preserves the separate
Create projects grant while admitting an agent's own trigger tools in direct chat.
The UOA-bound directory regression uses a real custody credential and signed
upstream requests; local membership rows cannot satisfy its project discovery.
Prompt coverage confirms that own-trigger tools can use the acting agent's identity
without a directory grant.
The UOA arrival regression retries an authority-deferred outbox event without
deleting it, verifies agent-only wake identity, and checks original-custody
revocation at queued admission and ticket-tool confinement. It also completes
Ledger attribution from the actual queued actor. Runtime coverage sends a
configured agent call through the routed model client, preserves the captured
UOA billing identity without a human tool carrier, and refuses tenant mismatches
and absent authorizers. The UOA case executes the actual label/priority, comment
and close tools through a scoped provider adapter with an admitted connection
epoch. It includes the shared agent’s instruction source, rejects private and
protected-only agent sources without borrowing the installer’s roster identity,
and checks selected-team visibility through the canonical database predicate.
Run `test:ticket-source-work` for team-admin and the GitHub adapter's ordinary
tests for provider labels, comments and closure.

UI checks stay local: `pnpm --filter @nessie/admin test:e2e:agent-triggers
--issue-triage-only` uses the existing real editor/detail fixture at desktop
and phone widths. It covers no connected repository, a configured source,
the saved config sent to the server, and its repository name on the detail page.
The live acceptance follows a normal conversation with CTO or the Head of HR,
reads the saved rule, creates controlled GitHub issues and checks labels,
Nessie priority, duplicate comments/closure, and no work on imported backlog.

Run `pnpm exec turbo run test lint typecheck --filter=@nessie/board-source-github
--concurrency=2` on Maxis, with `DATABASE_URL` exported as required by the testing
standard. These adapter tests do not access PostgreSQL. No native build or
rendered UI change belongs to this gate.

OAuth callback admission: run `pnpm exec turbo run test:board-source-oauth
--filter=@nessie/api --concurrency=2`. The real global authentication hook must
admit provider redirects without a bearer, reject unknown state, preserve
rate limiting and require bearer admission for every account-management route.
These route and callback-page tests do not access PostgreSQL.

`open-issues.test.ts` exercises initial and existing source checkpoints, more
than one page of old open and closed issues, pull-request exclusion, complete
repository history, provider failure/retry and the following poll. The history
marker must survive comment pages; old timestamps must not rewind the delta clock.
Issue and comment pages contain ten rows because GitHub also includes large PR
bodies; the transport's 1 MiB response limit remains enforced.

For the live flow, open Board settings → Connected sources → Connect a source,
select the connected GitHub account and repository, and attach it to that board.
After sync, check that an open issue older than
the history window appears with its GitHub link, alongside an older closed issue.
Compare all imported issue IDs with the repository's issues in every state; a
populated board alone does not prove completeness. Verify a subsequent poll
retains the same source.

Deployment credentials: run `node --test scripts/github-board-credentials.test.mjs`
on Windows or Linux. Covers atomic pair updates, rejected input, secret-free
output, permissions and SSH transport. Credentials belong in the repository
Actions secrets described in [deployment configuration](../deployment/configuration.md#project-board-sources).

Closed issues remain visible in Closed: completed and not-planned closures both
use the Done lifecycle category, retain their GitHub reason, and are not provider-archived.
`normalise.test.ts` covers both the import and suggested mappings.
Existing checkpoints automatically reread repository history after a provider
projection version changes, before resuming the saved comment page. The refresh
preserves both clocks, retries its own page cursor, and never changes GitHub.
`open-issues.test.ts` covers this recovery from an already-complete history
checkpoint and an older partial history cursor. In the live board, map both
closed reasons to Closed and compare column counts and issue IDs with GitHub.


## Repository issue workflow

A dedicated repository board starts with Open, In Progress and Closed. Open
issues with the reserved `in-progress` label are In Progress; all other open
issues are Open. Every closed issue is Closed, regardless of its closure reason
or any retained progress label. Moving a ticket updates GitHub first: In Progress
adds the label (creating its repository definition on first use), Open removes it
and reopens the issue, and Closed removes it and closes the issue. Label mutations
use GitHub's add/remove endpoints and preserve unrelated labels. A close received
from GitHub never removes the label. Reopening it there retains that workflow
signal. A refused provider mutation cannot be reported as a successful move.

New repository connections use read/write mode. Existing connections retain
an explicit read-only choice; their missing workflow mapping is upgraded under
the original connection authority. Boards containing native tickets or other
sources retain their existing layout. Dedicated repository boards reuse the
Open/In Progress/Closed column identities and remove only surplus columns.

Run the adapter `test lint typecheck` gate above, plus `test` for
`@nessie/board-sources`, and `test:ticket-source-work` through Turbo on
`@nessie/team-admin` and `@nessie/worker`, with an exclusive migrated
`DATABASE_URL`. The new database workflow suite covers automatic columns,
existing-source recovery, mixed-board preservation, real move/write-back
integration, mirrored labels, no extra human assignment, and upstream closure.
Repository import versions control both history recovery and the item fingerprint
so old projections are repaired even when GitHub content has not changed.

Live acceptance: connect a repository through Board settings, check the automatic
three columns, then move a controlled issue through Open → In Progress → Closed
→ Open. Check its actual GitHub state and labels after every move. Close it on
GitHub while the label remains and check that Nessie renders it in Closed without
removing that label. Compare all visible issue IDs against the repository.

The automatic-column screenshots and their exact revisions are in
[workflow evidence](evidence/github-issue-workflow/README.md).

Echo suppression tracks the latest observed provider fingerprint. A genuine
upstream change clears the previous outbound fingerprint, so closing or reopening
back to an earlier state is applied rather than mistaken for an old write-back.
`board-source-apply.test.ts` exercises both reversals after a confirmed echo.
Existing mismatched lifecycle projections are repaired on the next observation,
even with an unchanged fingerprint; echo repair records no duplicate move event.
