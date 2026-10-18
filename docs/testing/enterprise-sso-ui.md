# Enterprise sign-in: customer interface

The owning Nessie surface is **Admin → Security → Single sign-on**
(`/admin/security?tab=sso`). **Admin → Organisation → Profile** has an
in-context link to that same view. These are two doorways to one implementation.

The organisation's owners and admins can read its live connection status.
Nessie shows the current organisation, connection names and plain descriptions
of their status, plus the current required-sign-in policy. It does not offer
connection editors, activation switches, provider secrets or a billing gate.
An unavailable UOA read is a retryable failure, never an empty connection list
or an “off” state. An unbound installation explains that this UOA capability
is unavailable.

**Manage in UnlikeOtherAI** appears only when UOA's returned `canManage`
capability permits it. This preserves Nessie owner/admin status visibility
without granting upstream ownership. The selected organisation's canonical
UOA owner manages the connections; a Nessie admin is not a platform superuser.
The action requests a management entry from Nessie's backend and
opens the server-validated UOA authentication destination through the existing external
authorization adapter. Native hosts use its acknowledged browser handoff.
UOA completes a fresh independent sign-in before granting management access;
the initial URL is only an intent, with no management credential or claimed expiry.
The request and handoff retain the current team-content fence, so a delayed
response cannot open another organisation's settings after a team/account
change. No browser-authored return URL or product bearer is involved.
An expired or enterprise-only management proof is a distinct refusal. The view
explains that independent authentication is required; until UOA exposes the
secure reauthentication entry, it reports that step as unavailable rather than
inventing a sign-in destination. Wiring that entry remains a rollout prerequisite.

The `organization` facade owns both commands and the shared-schema response
validators. The status key includes organisation, user and session identity;
status is refetched on return to the app. A disabled query also checks its
manager guard when retried manually.

## Organisation sign-in links

A registered organisation sign-in entry opens `/login?sso_intent=<opaque>`.
The outside-stack intent registry declares `sso_intent` and the existing
`launch` hint. The shared consumed-intent owner captures and strips them
through the navigation framework, preserving unrelated URL state.

The person chooses **Continue with UnlikeOtherAI**. The opaque value passes
through the existing external-auth launcher and is saved beside the ordinary
PKCE verifier and state. The normal Nessie authorize request receives
`ssoIntent`; its server-owned UOA integration forwards `sso_intent`. The browser
never selects or redirects directly to a customer identity provider.
Enterprise continuations use the exact registered config URL through both
authorize and token exchange. A saved sign-in theme cannot add query parameters
to that pinned URL; ordinary sign-in retains its theme selection.
Invalid or oversized values fail before replacing a pending PKCE flow.
Completion or explicit cancellation clears the pending record, including its
intent. The server owns the intent's lifetime, use count, destination and
admission; a browser value is not proof of access.

Organisation intent entry does not silently reuse a signed-in account, offer
local-password sign-in or import another saved session. Unsupported native
entry offers **Continue in browser**. The auth facade requests a validated web
entry from `/api/auth/enterprise-sso/browser-entry`; the server chooses the
configured public admin origin and fixed login path. The existing acknowledged
native authorization adapter opens that ordinary web PKCE entry. An unavailable
entry remains retryable. The app does not construct a URL from its native
origin, launch a password fallback or use an unsupported callback flow.

## Focused verification

With the required `DATABASE_URL` exported, run the render-free regression gate
through Turbo:

```text
pnpm exec turbo run test:enterprise-sso --filter=@nessie/admin --filter=@nessie/client-core --concurrency=2
```

This covers scoped status-query guards, runtime contract ownership, opaque
intent bounds and existing PKCE state/restart/callback invariants. These
selected client tests do not query the database; no database behavior is
claimed by their pass.

Run the local headless browser journey with this worktree's free
`NESSIE_API_PORT` / `NESSIE_ADMIN_PORT` pair:

```text
pnpm --filter @nessie/admin test:e2e:enterprise-sso
```

It starts this checkout's Vite server, verifies `@vite/client`, and controls
only HTTP responses against the real application. Screenshots are written to
ignored `e2e/screenshots/enterprise-sso`. Cases cover loading/empty/draft/active/disabled/
suspended/local/unavailable status, owner/admin visibility, member refusal,
management failure and UOA handoff, plus valid/invalid/native sign-in links,
URL consumption and the state/challenge-bound authorize request at 390px and
1280px. The fixture's UOA pages establish client handoff, not real provider
authentication or production readiness. Browser suites remain outside CI.
`NESSIE_SSO_E2E_GROUP=status|login|loading` selects a focused rerun; the default
runs every group. The unsupported-native case supplies a shell marker and a
no-current-deep-link bridge, and proves that no native authorize request starts;
only the server-returned browser entry is handed to the operating system.

New copy is translated in all seven supported locales. Run
`pnpm lint:translations`, navigation gates and changed-component lint/typecheck.
Actual UOA protocol, independent recovery, assurance, migration and revocation
acceptance remain separate server and rollout prerequisites.
