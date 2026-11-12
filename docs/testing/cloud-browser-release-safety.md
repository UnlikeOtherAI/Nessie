# Cloud browser release recovery

Cloud Browserbase releases use expiring claims. A later worker can take over an
abandoned stop; the old worker cannot complete or undo the replacement claim.
Provider connect URLs must use the exact approved Browserbase hostname.

The Browser column and its existing close/reopen controls remain the user entry
points. Verify failed provider stops, expiry takeover and reopen through those
controls on desktop and phone. No rendered layout changes in this scope.

On Maxis, apply `20261112180000_cloud_browser_release_claim` to an isolated
database and generate Prisma. Export `DATABASE_URL` and `TZ=UTC`, then run:

```sh
pnpm exec turbo run test:finance-browser --filter=@nessie/browser-cloud --concurrency=1
pnpm exec turbo run lint typecheck build --filter=@nessie/browser-cloud --concurrency=1
```

The provider hostname, provider release and PostgreSQL release-takeover tests
are included in the existing browser-cloud gate. Their source was reviewed on
Minis; runtime checks and the browser flow remain pending on the integrated head.

The original mixed candidate's Computer sessions, local browser cookie imports
and their shared personal-browser authority changes are excluded. This isolated
migration adds only cloud-provider release fields; it does not change Computer
or cookie-import tables. The reaper does not invoke the excluded cookie-import
recovery module.
