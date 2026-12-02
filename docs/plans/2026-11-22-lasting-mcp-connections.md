# Lasting MCP connections

Status: plan approved 2026-11-22, not built. Owner decision: follow the industry standard.
Reviewed adversarially before build; its findings are folded in below.

## The problem

A program a person connects to Nessie (ChatGPT, Claude, Claude Code, a CLI
agent) stops working on a fixed date, used or not. Every connection is pinned
to the proof of the UnlikeOtherAI (UOA) sign-in its approver was using, and
that proof has an absolute deadline: thirty days for a remembered login, seven
otherwise. `AGENT_CREDENTIAL_TTL_MS` (ninety days) is only a ceiling above it.
A connection approved on 22 November 2026 dies on 22 December 2026 even if it
ran every minute in between.

[UOA session assurance](../standards/uoa-session-assurance.md#agent-credentials)
already names the gap: "A separate long-lived delegation needs an explicit UOA
authorization design; a local refresh cannot extend the proof." This plan is
that design.

## The industry standard

| Source | Rule |
|---|---|
| RFC 9700 (OAuth 2.0 Security BCP, §2.2.2, §4.14) | Public-client refresh tokens MUST be sender-constrained or rotated; replay of any invalidated token from the chain revokes the active one; refresh tokens SHOULD expire after client inactivity; MAY be revoked on security events. |
| MCP authorization, 2026-07-28 security considerations | Short-lived access tokens (SHOULD); authorization servers MUST rotate refresh tokens for public clients (OAuth 2.1 §4.3.1). |
| Microsoft Entra | Refresh token max inactive time 90 days, extended on use. |
| Atlassian | Rotating refresh token, 90 days reset on use, revoked on password change. |
| Google | No fixed clock; revoked after six months unused or on security events. |
| GitHub | App user tokens: 8-hour access, rotating 6-month refresh. OAuth apps: revoked after one year unused. |
| UOA's own OAuth refresh (`schema.oauth.ts`) | Rotating family; predecessor within 120 s returns the same successor; later reuse revokes the family and bumps the credential epoch. |

The common shape: **short-lived access tokens, rotating refresh tokens with
chain-wide replay detection, and a grant that ends on disuse or revocation,
not on a calendar date.**

## Decisions

1. **A connection lasts until revoked or 90 days unused.** No calendar date by
   default. An organisation can set a maximum lifetime (UOA policy, shipped in
   the first release, not deferred); an enterprise SSO policy can impose one.
2. **Only the program's own use keeps it alive.** An MCP call or a refresh
   slides the idle deadline. Revocation intake, reconciliation walks and
   background work signing as the person never do.
3. **Short-lived access tokens and rotating refresh tokens** (one hour) for
   OAuth clients, and for device-grant clients that ask for them.
4. **Replay of any retired refresh token** beyond a 120-second leeway revokes
   the connection in Nessie and its grants in UOA.
5. **UOA owns the long-lived authority, as an agent-connection job grant.** It
   is not session proof and never passes for it.
6. **Revocation is epoch- and membership-bound, not a list of events.** The
   grant records UOA's credential epoch (`tv`); renewal rechecks epoch, role,
   team membership and, for SSO sign-ins, the enterprise policy and
   provisioning state. Password reset, 2FA change, "sign out everywhere",
   removal from the team or organisation, SSO deprovisioning and the person's
   or an owner's Revoke all end it. Signing out of one browser does not.

## UOA: an `agent_connection` job grant

Reuse the job-grant family (`API/src/routes/root/llm-job-grants.ts`,
`/auth/job-grants`) rather than a new grant type or an extension of
`/org/assurance/validate`. It is already person-bound, issued to a confidential
client with a persisted encrypted handle, recovers lost responses by request
id, rechecks mapping, role, epoch and membership on renewal, and revokes
idempotently even after membership loss.

- **Purpose `agent_connection`.** Differs from `research_job` only in
  lifetime: an idle deadline (now + 90 days on each *touching* renewal) under
  an optional organisation or SSO-policy cap, instead of a fixed
  `authorized_until`.
- **Issue** with Nessie's domain bearer and a fresh subject assertion from the
  approver's **live** session proof for that organisation and team, binding
  `request_id` = (Nessie authorization request id, team). Same request id and
  binding returns the same handle.
- **Renew** (`touch: true | false`) rechecks the
  `ConfidentialDelegationMapping` for the downstream resource, the user's
  epoch, role and current team membership, and for an SSO-sourced grant the
  source method, connection revision and generation, external identity
  `ACTIVE` and `assertEnterpriseProvisioningActive`. It returns a
  resource-bound access token of at most 120 seconds and the current idle
  deadline. Only `touch: true` slides the deadline.
- **Admission.** The renewal itself answers admission: it returns the
  person's current org context (role, teams, team roles) and the deadline, so
  `GET /org/me` is not overloaded with a grant kind.
- **Never human presence.** An `agent_connection` grant never satisfies
  `global_account_control`, `session:broker`, `token.provision`, step-up,
  team-session issuance or the issuing of another grant. Downstream scopes are
  the explicit list in its mapping (e.g. `ai.invoke` for Ledger). Nessie holds
  grants as a first-party product (`FIRST_PARTY_AGENT_CONNECTIONS`, at
  `api.nessie.works` for `https://api.nessie.works/mcp`), on from the start;
  any other product needs an `agent.connection` mapping.
- **Revoke** by handle, idempotent, serialised with renewal. Epoch bumps end
  every grant without a per-trigger event; Nessie learns at its next renewal,
  which every admission performs within the thirty-minute recheck cap.
- **Built** in UnlikeOtherAI/UnlikeOtherAuthenticator#176 as a dedicated
  `AgentConnectionGrant` table and `/auth/agent-grants` routes beside the
  SalesNerd job grants, whose code is product-specific.

## Nessie changes

- **Issue inside redemption.** The grant is requested inside the device-grant
  redemption or authorization-code exchange transaction, from the approval's
  captured proof, with the idempotency key above. If the local transaction
  rolls back, Nessie revokes the handle. Additional teams each issue their own
  grant from a session in that team, as the several-teams rule requires.
- **Custody.** The handle is stored encrypted under the `uoa.assurance` key
  ring in a custody row of its own kind; its random local id is what
  `AgentAccessCredential.uoaIdentity` and `AgentAccessCredentialTeam.uoaIdentity`
  carry, so queued work keeps one id. The idle deadline is cached once, on
  that row, written by a monotonic conditional update; UOA's answer is the
  authority. The expired-custody sweep revokes in UOA before erasing.
- **Admission.** `readDelegatedCredentialAuthority` and per-tool team
  admission (`admitAgentTeam`) renew the grant with `touch: true` instead of
  reading the approver's session proof. The thirty-minute recheck cap and
  live roles are unchanged. The actor context is marked grant-derived, and
  every check that requires a human's live custody (pairing approval,
  executor owner confirmation, voice device issuance, account control)
  refuses it.
- **Background signing.** Work an agent starts signs downstream calls with a
  renewed resource-bound token (`touch: false`) instead of the approver's
  session proof.
- **Refresh tokens.** Each connection has a refresh chain id. Every retired
  refresh-token hash is kept until the connection ends. Refresh takes a row
  lock (`SELECT … FOR UPDATE`), rotates both tokens, and renews the grant with
  `touch: true`. The successor pair is kept encrypted for 120 seconds so a
  predecessor presented in that window gets the same successor back; any
  retired token after it revokes the connection, revokes its UOA grants and
  alerts the person once.
- **Device grant.** `POST /mcp/auth/device` takes an opt-in
  `"refresh": true`. With it, redemption returns a one-hour `nag1_` access
  token and a `nagr1_` refresh token, refreshed at `POST /mcp/auth/token` with
  `grant_type=refresh_token`. Without it, behaviour is unchanged: one bearer
  until the approver's proof expires, never extended, so static-header CLIs
  keep working exactly as today.
- **Every new connection alerts its person** (a `UserAlert` naming the
  program, its redirect host or "device code", and its teams), because a
  phished device code now becomes lasting access. The existing pairing
  setting in the settings cascade already lets an organisation switch pairing
  off.
- **Consent and Programs.** The panel says the program works "until you
  revoke it, or after 90 days without use" (or until the organisation's
  maximum). Programs shows "Last used …" and, per team, "Expires if unused
  until …". A connection ended by idle expiry, replay, epoch or policy says
  which. All strings translated; nessie.works/docs Security › Programs updated.

## Paired computers

A paired Nessie Computer holds the same kind of grant, with the executor as its
connection: issued from the owner's live sign-in at pairing or Confirm, and
renewed with `touch: true` by the worker only while the computer's own signed
heartbeat is recent, which is that program's own use. A revoked or removed
computer's grant is revoked. See
[UOA session assurance](../standards/uoa-session-assurance.md#computers-hold-their-own-grant).

## Existing connections

No silent upgrade: they hold no grant and no consent to one. Programs offers
**Keep connected** on each: the person's live session issues the grant, shows
the new consent text, and swaps the custody id in place, so ChatGPT and
Claude keep their tokens and need no reconnect. Device-grant connections
re-pair to opt in to refresh.

## Delivery order

1. UOA: agent connection grants, idle and capped lifetime, `touch`,
   SSO-policy rechecks, renewal admission, human-presence exclusions, tests;
   on for Nessie from the start (UnlikeOtherAI/UnlikeOtherAuthenticator#176).
2. Nessie: issuance in redemption, custody, admission and team admission,
   grant-derived actor marking, background signing, refresh chains with
   leeway and replay revocation, device-grant opt-in, alerts, consent and
   Programs copy, Keep connected, docs, release note — shipped on, no flag;
   focused `test:mcp-oauth`, device-grant, team-admission and multi-replica
   refresh-race tests; migration.
3. Update [UOA session assurance](../standards/uoa-session-assurance.md#agent-credentials)
   and [paired agents](../standards/paired-agents.md) to the shipped model.

## Owner decisions (2026-11-22)

- **No default absolute cap**, as Google and Microsoft. An organisation or an
  enterprise SSO policy may still set a maximum lifetime.
- **Removal from one team ends only that team's grant.** The connection keeps
  working in its other teams; replay, the person's Revoke and an epoch bump
  still end every grant on the connection.
