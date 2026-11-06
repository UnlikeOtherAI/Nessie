# GitHub board sources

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

Repository issues use Open and Done: completed and not-planned closures both
suggest Done, retain their GitHub reason, and are not provider-archived.
`normalise.test.ts` covers both the import and suggested mappings.
Existing checkpoints automatically reread repository history once after the
closed-state correction, before resuming the saved comment page. The refresh
preserves both clocks, retries its own page cursor, and never changes GitHub.
`open-issues.test.ts` covers this recovery from an already-complete history
checkpoint and an older partial history cursor. In the live board, map both
closed reasons to Done and compare column counts and issue IDs with GitHub.
