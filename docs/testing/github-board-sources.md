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
than one page of old open issues, pull-request exclusion, bounded completed
history, provider failure/retry and the following poll. The rescue marker must
survive comment pages; old issue timestamps must not move the history cutoff.

For the live flow, connect GitHub from Admin → Apps and connections → GitHub,
then attach a repository under Project → Settings → Connected tools with the
destination board selected. After sync, check that an open issue older than
the history window appears with its GitHub link. Compare all imported open
issue IDs with the repository's open issues; a populated board alone does not
prove completeness. Verify a subsequent poll retains the same source.

Deployment credentials: run `node --test scripts/github-board-credentials.test.mjs`
on Windows or Linux. Covers atomic pair updates, rejected input, secret-free
output, permissions and SSH transport. Credentials belong in the repository
Actions secrets described in [deployment configuration](../deployment/configuration.md#project-board-sources).
