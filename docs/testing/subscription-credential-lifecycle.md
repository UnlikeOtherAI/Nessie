# Personal AI credential lifecycle and billing checks

Use an isolated migrated PostgreSQL database on Maxis. Export `DATABASE_URL`,
`TZ=UTC` and the test encryption key ring for the entire Turbo run, as described
in [testing](../standards/testing.md). Apply the new forward migration and
regenerate Prisma before compiling. These are candidate verification commands,
not a record of successful runs.

## Focused automated checks

```sh
pnpm exec turbo run test:model-discovery --filter=@nessie/model-subscriptions --filter=@nessie/team-admin --filter=@nessie/api --filter=@nessie/worker --concurrency=2
pnpm exec turbo run test:billing-organisation --filter=@nessie/api --concurrency=2
pnpm exec turbo run test --filter=@nessie/xero-connect --concurrency=2
pnpm exec turbo run test:server-codex-retirement --filter=@nessie/model-subscriptions --filter=@nessie/worker --concurrency=2
```

`credential-lifecycle-postgres.test.ts` uses real database transactions and
controlled provider/vault barriers. It covers a refresh losing to relink,
delayed disconnect deletion, an active pointer named by a legacy tombstone,
uncertain refresh and failed publication, simultaneous readers, expired
claims, rollback and a vault write completing after its first cleanup pass.
UOA-bound fixture rows have no local membership; live owner-reader decisions
allow or refuse listing, discovery and spending. The existing unit fixtures
cover the unbound local membership path. This does not substitute for a real
UOA session and revocation exercise.

API model-picker fixtures use explicit unbound local principals, or real
encrypted UOA custody prepared by the canonical authority fixture with no
copied memberships. The replacement-card HTTP fixture admits the original
actor before the route consumes that authority under the model update lock.

The worker subscription-lane regression checks original owner custody before
and after the vault read and refuses dispatch when that read overlaps
revocation. It does not depend on a fixed number of internal authority checks.

`model-subscription-device-postgres.test.ts` starts the supported Grok device
flow against a controlled HTTP endpoint beneath pinned transport. It covers
two pollers, two confirmers, cancel during exchange and confirmation, expiry,
lease loss and cleanup retries without another browser request.

`model-prices-assurance-route.test.ts` injects the actual price route with an
instance-owned encrypted assurance resolver. A valid receipt reaches the
quote endpoint; revoked and mismatched receipts do not. Keep the API factory
wired to that resolver in `registerInferenceModelCatalogRoutes`.

`xero-idempotency.test.ts` exercises the tools through pinned transport with
an idempotency-enforcing double. It covers newline-containing keys, reordered
retries, equal-size different bytes, sanitized names, unreadable attachments
and bounded chunked downloads. No test mutates a live Xero account.

Run the affected lint, typecheck and build graph for API, worker,
model-subscriptions, team-admin, xero-connect and the website. Run migration
lint, release-note lint, translation lint and the upgrade-path test. Rebuild
the worker before testing an embedded-worker development server. Native
packaging is not evidence for these flows; resolve native input scope from
the final integration diff before scheduling any native work.

## Manual flows

Record the host, exact candidate SHA, environment and observed results.

1. Sign into a UOA-bound test organisation with no local membership mirror.
   Open **Your settings → Connected accounts → AI plans**. Link a plan,
   refresh its models, choose it from the agent’s **About → Model → More
   options**, then send a message. Revoke the member’s access and repeat;
   an outage or revocation must not spend or reveal the owner’s catalogue.
2. Reconnect while a controlled refresh is waiting. Release the old refresh;
   the new account generation must remain selected. Simulate a consumed
   refresh token whose response is lost; a second run must request reconnect
   without repeating that refresh. Reconnect through the existing button.
3. Start Grok sign-in in two tabs. Exercise the verification link and code,
   confirm the account once, cancel during an exchange, and let an exchanged
   grant expire. Recover a temporary vault deletion failure through maintenance
   alone. No stuck state is removed by hand.
4. From an assured owner/admin session, inspect the existing model-price
   disclosure. Revoke or mismatch custody and confirm no quote is issued.
5. With explicitly authorised Xero sandbox access, attach a receipt, repeat
   it, and try another same-size receipt under the same sanitized name. Inspect
   the remote bytes and conflict. Create and retry a synthetic draft batch,
   then the newline-key counterexample; inspect invoice identities. Live
   provider access is required for this check and remains separate from doubles.
6. Inspect `/docs/agents#model` and `/docs/agents#xero` at desktop and phone
   widths, in English and under one other language’s header. The guides are
   English-only. These are the only rendered content changes in this scope.

Existing controls include Connect, the provider sign-in link/code copy,
confirmation, Cancel, Reconnect, Disconnect and Refresh models. No new
keyboard-only control is introduced. Confirm their clickable paths during
the real flow; source inspection alone is not a rendered-flow pass.

## Integration and deployment

The API supplies `assuranceResolver: uoaAssuranceResolver` to the inference
model catalogue route helper and `deps.subscriptionSecrets ?? null` as the
seventh argument to `startApiMaintenance`. The existing recovery sweep runs at most
50 rows in each subscription stage every minute; it owns no new poller.

Drain every old API and worker before the generation migration, as required
by `deploy-incompatible-migrations.json`. Stable-name writers cannot coexist
with generation cleanup. Do not roll back to those writers. Reconcile
uncertain version-1 Xero bill creates before attempting them with version-2
keys; [Xero](../standards/xero.md#idempotency-version-rollout) describes why.
