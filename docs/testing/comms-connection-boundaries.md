# Comms connection boundaries

Run on the Windows Maxis host with an isolated, migrated Postgres database and
`DATABASE_URL` exported. Use the committed candidate revision; generate Prisma
after both new migrations. This document lists required checks, not results.

```sh
pnpm exec turbo run test:comms-boundaries --filter=@nessie/api --filter=@nessie/team-admin --filter=@nessie/worker --filter=@nessie/admin
```

The focused gate covers original-client OAuth proofs and one claim, Meta
sibling-team reconnects, exact-byte webhook intake and queue failure, delayed
legacy deliveries, zero/one/multiple Slack connections, subscription replacement,
credential refresh races, canonical mail-reader admissions without copied
memberships, newsletter requester address resolution, and native callback
readiness, duplicate completion and concurrent pending native flows.
Import fixtures stage the provider GET and finish through authenticated POST;
mail-route fixtures model exact local organisation/team membership. Newsletter
asset coverage archives the source through the canonical document service and
checks that the sent copy survives. The API declares its direct Google webhook
decoder dependency so the intake route loads in the installed package graph.
Missing-requester mail presentation retains its existing explanation for both
mailbox and Google mail, refusing before account reads or doorway publication.
API/worker/team-admin/admin lint, typecheck and builds remain required;
run the schema, comms-provider and website checks selected by the task diff too.

```sh
pnpm exec turbo run lint typecheck build --filter=@nessie/api --filter=@nessie/team-admin --filter=@nessie/worker --filter=@nessie/admin --filter=@nessie/schemas --filter=@nessie/comms-providers --filter=@nessie/web
pnpm lint:translations
node scripts/report-raw-ui-strings.mjs --check
pnpm lint:navigation-surfaces
pnpm lint:migrations
pnpm lint:release-notes
```

Apply both migrations and generate Prisma before those commands; exercise the
upgrade from the preceding schema as well as a fresh isolated database. The
mailbox input extraction also needs the existing mailbox-onboarding suite.

The current MCP callback change depends on worker12's
`recordOAuthProviderFailure({secretResolver, humanAuthority, …})` service contract.
The native envelope/query contract is preserved by native candidate
`e22e1bf031c524eb359ed9b897251430288c8c5c`.

Manual verification must exercise the existing doors:

- Apps detail Sign in/reconnect and the app setup chat card; Connections,
  Google/mailbox connect and the Comms connect chat card; Clients Facebook and
  Instagram setup; Mailchimp/LinkedIn import sign-in. Check browser success,
  denial, popup blocking/reopen, independent parallel attempts, session renewal,
  forwarding the provider URL to a different browser, and expired/replayed returns.
- On desktop and mobile native shells, use those same controls. Confirm the
  system sign-in returns to the current screen, sends the original callback
  query unchanged, exchanges only after the client completes, and refreshes the
  screen after completion. Exercise delayed app readiness, duplicated delivery,
  cancellation, expired session renewal and a team/account change during consent.
  No new sign-in screen or cookie transfer is permitted.
- Reconnect the same Meta Page from its owning team, then attempt it from a
  sibling team while active and disconnected. Inspect both endpoint/grant sets
  and the credential to confirm the refused attempt changes nothing.
- Open Gmail/shared mail and an agent-created mail doorway in a UOA-bound team
  without local memberships or profile fields; revoke the original admission
  and repeat. Send a newsletter test with a current live address and with the
  directory unavailable. Confirm exactly one intended recipient or no delivery.
- Delay an old provider refresh/401 until a reconnect finishes. Confirm the new
  token and active status survive. Submit signed/unsigned/stale webhook
  challenges/events, duplicate deliveries and an intake queue failure. Confirm
  no provider content is attributed directly from webhook bodies.

Existing local headless browser suites include `test:e2e:app-connection-recovery`,
`test:e2e:connected-mail`, `test:e2e:mailbox-onboarding`, `test:e2e:comms-meta`,
`test:e2e:comms-import` and `test:e2e:newsletter` in `@nessie/admin`. Extend the
relevant fixture with the proof/recovery cases above. Browser/native UI suites
stay out of CI. Provider credentials and native OS behaviour need real-flow
verification; static checks do not establish them.

The changed flows retain their on-screen Connect, Sign in, Reconnect, Retry and
Send a test buttons. No keyboard-only control was introduced. Website guide
copy changed on MCP, Customer channels, CRM and Newsletters: inspect desktop and
phone layouts, including an English-only guide under another language's header.

Both new migrations are in the deployment drain manifest. Stop old API and worker
replicas before migrating and starting the new revision: old writers omit
credential generations and client proofs, and old workers cannot consume new
minimal receipts. The updated worker accepts existing queued raw deliveries and
authenticates them against their saved arrival time.

The chat doorway uses the existing AppSetupCard and shared bound launcher;
workers no longer mint raw provider links. Verify it together with the callback
gate using [connector chat setup](connector-chat-setup.md), including current
account/team/assurance checks and pending completion after return or reload.
