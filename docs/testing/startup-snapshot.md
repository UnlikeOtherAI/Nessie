# Return-visit startup

Run `pnpm exec turbo run test:startup-snapshot test:ui:startup-snapshot --filter=@nessie/admin --concurrency=1`
locally with `DATABASE_URL` exported. Both tasks declare their workspace build prerequisites;
the rendering task remains outside CI.

`@nessie/admin test:startup-snapshot` (unit) covers the session snapshot's
binding to bearer, slot and origin, the fence, expired/due/opaque/imported
bearers, clearing with the bearer and the remembered tenant teams;
`@nessie/client-core` `test` covers the API client's pre-flight renewal. The
local-only `test:ui:startup-snapshot` mounts the real `AuthSessionProvider`:
first paint from the snapshot with `/me` held, a refused `/me` withdrawing it,
an expired bearer renewing with no `/me`, imported sessions, a peer tab's
bearer change and renewal on `online`/`pageshow`. The local headless
`test:e2e:startup-snapshot` (never CI) drives the real admin on a synthetic
tenant origin: `/api/auth/me` started while `/api/hosts/resolve` is held,
`/api/hosts/team` asked while `/me` is held, the shell painting
on a cold return before `/me` answers, an expired bearer sending nothing
before its renewal, and an expired bearer with its snapshot painting while the
renewal is held — the renewal its first auth request and API-client data reads
waiting for the new bearer. Heartbeat and authenticated avatar fetches use their
own transport and can still send an expired bearer before recovering from its 401;
this suite does not claim pre-flight renewal for those requests.
Screenshots go to `admin/tmp/startup-snapshot-ui/`. See
[authentication](../deployment-modes-and-auth-spec/authentication.md#token-lifecycle).
