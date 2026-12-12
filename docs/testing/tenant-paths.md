# Organisation subdomains and team paths

The [address contract](../standards/team-hosts.md) is
`https://<organisation>.nessie.works/<team>/<screen>`. Shared browser login is
`https://nessie.works/login`; all requests still use `https://api.nessie.works`.

Export `DATABASE_URL`, `TZ=UTC` and the hosted test encryption ring described in
[testing](../standards/testing.md), then run:

```sh
pnpm exec turbo run test:tenant-paths --filter=@nessie/api --filter=@nessie/admin --concurrency=2
pnpm exec turbo run typecheck --filter=@nessie/admin --filter=@nessie/web --concurrency=2
```

For address lookup, membership and handoff issuance changes, the narrower
`pnpm exec turbo run test:tenant-addresses --filter=@nessie/api --concurrency=2`
gate uses only Fastify route fixtures. Export `DATABASE_URL` as above; this
gate makes no database connection and provides no database coverage. It covers
address outages, genuine missing addresses, exact-person membership and refusal
to transfer missing, expired, revoked or mismatched source credentials.

The broader `test:tenant-paths` gate also requires a migrated test database for
the request-admission integration tests. It covers basename conversion, copied paths, same-organisation team
switches, notification/call links, exact-person membership, inaccessible teams,
sole-team stability, homepage links and signed cross-origin handoffs. It uses
scoped fixtures and request-admission database tests; it does not authorize a
native build or a full database suite.

Run the actual browser locally and headless on this worktree's fixed port pair:

```sh
pnpm --filter @nessie/admin test:e2e:tenant-org-address
pnpm --filter @nessie/admin test:e2e:tenant-handoff
node web/e2e/team-entry.mjs
```

The organisation journey covers signed-out entry, root-to-team entry, deep
links, a multi-team directory, same-origin switching, foreground tab recovery,
resolver outages and timeouts, retries, and missing addresses. The handoff
journey covers cross-origin account selection, reauthorization, cancellation,
stale destination sessions, rejected proofs and throttled recovery. Shared entry
also verifies that a failed address read can retry and preserve the requested
profile screen at the tenant destination. A delayed incoming-return validation
also holds the shared entry so it cannot substitute the active team. API/provider replies are fixtures;
these suites make no live identity-provider calls.

Both journeys capture desktop and phone states. Set
`NESSIE_TENANT_PATH_EVIDENCE` and `NESSIE_TENANT_HANDOFF_EVIDENCE` to output
directories. Preserve before/after evidence outside disposable worktrees before
cleanup. Browser and component-rendering suites remain local-only.

The homepage journey checks signed-out, signed-in and unavailable-address tiles,
the header/account doorway, the product illustration and the Site Agents setup
link. It starts its own web source server on `WEB_E2E_PORT` (5481 by default).
`NESSIE_WEB_ENTRY_EVIDENCE` selects the screenshot directory. For matching base
evidence, point `NESSIE_WEB_ENTRY_ROOT` at an archived base checkout and set
`NESSIE_WEB_ENTRY_REVISION=before`; only the expected API fixture URLs change.

For hosting changes, compare all top-level React Router routes with the apex
nginx proxy list, verify separate `/assets/` and `/admin-assets/` namespaces,
and run the production-image CI checks. A public deployment check must verify
the homepage, `/login`, an organisation/team deep link and the unchanged API.
