# Connector setup in chat

The owning surface is the existing `AppSetupCard`; `connector_install` and
`connector_authorize` are its in-conversation doorways. They post a stable
`app_connect_request` pointer, never an authorization URL. The request holds
the exact installed connection, original requester and selected team, original
identity/assurance reference, scope, and attempt revision. Repeated installation
at the same catalogue/scope reuses the installation. Reauthorization never
creates a replacement instance.

The card's masked key form and provider-consent link are shared with Apps as
`AppSecretForm` and `AppAuthorizationLink`. Its existing client and resource
forms remain the only chat implementations. The active client begins through
`/api/agent-app-connection-requests/:id/begin` or `/client`. The Apps handshake,
encrypted transport writer, and denied-callback secret resolver are unchanged.
Metadata contains no verifier, proof, credential or provider result.

## Original-client completion

All worker05 callback families use one `registerBoundOAuthCallback` boundary:
MCP/Apps/chat, Google, Microsoft, Slack, Meta, Mailchimp and LinkedIn. The public
GET only stages the encrypted provider result. It cannot exchange a code or
apply a denial. Native retains its existing challenge/verifier and callback
proof protocol. Browser GET requires the initiating HttpOnly cookie and issues
a second HttpOnly result-proof cookie. Browser POST `/callback/complete` sends
only `{state}` under the active authenticated account and selected team. Both
browser cookies and the original account/team/assurance must match. Native POST
still sends `{state, verifier, proof}` and now also rejects changed assurance.

`completeOutboundOAuthBinding` returns no result while a browser is waiting;
the route responds with `{pending: true}`. A single atomic claim admits provider
exchange or denial handling. Wrong identity, missing proof, expiry and replay
never reach that handler. Pending browser records contain state, callback
path, optional stable connection id, completion status and expiry, scoped by API origin/account/organisation/team. The existing
API client provider completes them after reload or return, with current auth;
it never switches context or restores old credentials. Apps/chat retain the
provider-return page. Full-page mail and Meta retain their existing return
routes; imports retain their popup return. Completion invalidates authenticated
status reads. Pending responses retain the attempt; one poll runs at a time,
at most every two seconds (including focus events), bounded by the ten-minute
expiry. A poll racing delivery of the GET result cookie also stays pending.
Concurrent tabs cannot overwrite a successful claim with the loser's refusal.
If the GET response carrying the result cookie or native return is lost,
repeating that exact callback restores its original proof from encrypted staging.
A different result, expired binding or already claimed flow cannot replace it.
Ordinary bearer renewal
does not change the saved identity or assurance. No bearer is persisted in
these records. Apps reconnect does not treat an old active credential as
proof of a pending or refused attempt. No provider result enters the transcript.

Cancel and Retry on the chat request acquire the existing action lock and the
callback row lock, then advance its revision. A late callback cannot write a
credential for the superseded attempt. Cancellation leaves the installation
intact. A still-active old credential cannot make a new attempt appear complete.

## Candidate verification on Maxis

Minis is restricted to lightweight checks for this task. The candidate has not
been installed, built, typechecked, exercised against a database, or used in a
browser. No screenshots were captured. The following checks are **UNRUN** until
the coordinator runs them on Maxis over SSH, at the candidate revision in an
owned verification worktree. Reserve resources and use the isolated database
procedure in [the testing standard](../standards/testing.md); export that
fixture's `DATABASE_URL` before Turbo. Do not use a shared application database.

```powershell
pnpm exec turbo run test:connector-chat --filter=@nessie/api --filter=@nessie/admin --concurrency=2
pnpm exec turbo run test:comms-boundaries --filter=@nessie/api --filter=@nessie/admin --concurrency=2
pnpm exec turbo run test --filter=@nessie/mcp-manage --filter=@nessie/schemas --concurrency=2
pnpm exec turbo run lint typecheck --filter=@nessie/api --filter=@nessie/worker --filter=@nessie/admin --filter=@nessie/mcp-manage --filter=@nessie/schemas --filter=@nessie/web --concurrency=2
pnpm lint:translations
pnpm lint:navigation-surfaces
pnpm --filter @nessie/admin test:e2e:connector-chat
pnpm --filter @nessie/admin test:e2e:app-connection-recovery
```

The connector-chat API gate imports the actual worker tools, persists the card,
starts the actual shared OAuth handshake, checks browser proof forwarding,
rejects another recipient/team, cancels/retries, and checks old callback refusal.
The browser-completion PostgreSQL suite exercises GET staging, pending reads,
changed account/team/assurance, matching completion, concurrent claims, replay
and denial for every shared callback family. Existing native proof tests remain
in the gate. The original-authority PostgreSQL suite uses real encrypted UOA
assurance custody to verify renewal under the original reference succeeds and
a healthy successor login cannot replace it. Card reads use that same prepared
authority with zero local organisation/team membership copies, then check the
product conversation membership. Serialized actors, later-login substitution,
withdrawn conversation access and revoked original custody cannot read the card.
The browser journey clicks real card controls at 390 and 1280 px,
including blocked popup, reload, retry, cancel, denied consent and ready state.
Both journeys capture no screenshots by default. The recovery runner accepts
`--capture` for planned evidence only; every captured image counts toward the
user's final cap of twenty.

Also manually exercise real chat → Sign in → provider consent → same card ready,
and account/team/assurance switch before returning, on Maxis. Verify the API-key,
own-client and resource forms where applicable, the Apps key dialog after its
shared-form refactor, and the changed English MCP guide under English and a
non-English header. These flows remain **UNRUN**, not implied by fixture sources.

If the process fails after the atomic callback claim but before provider exchange
finishes, the user must explicitly retry sign-in; the candidate does not claim
transactional exactly-once delivery to an external provider. Pending-before-claim
recovery is automatic and bounded.

MCP refresh-family replay remains held pending seamless retry design. No Computer,
local inference, local browser/helper or native bridge changes are included.
