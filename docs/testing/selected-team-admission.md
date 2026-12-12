# Selected-team admission and recovery

Ordinary session requests default to selected-team admission. A fresh UOA
organisation verdict must include the exact selected team's external ID, and
that non-system local team must bind the same external organisation inside the
selected local organisation. Local flags/projections and stale roles grant
nothing. Resource and source-disclosure checks remain independent.

The existing Fastify route config `sessionAuthority: organization` is explicit
at identity/org-owned routes: Me, auth sessions/password/source team recovery,
UOA profile avatar, organisation descriptor/membership/ownership management,
and organisation/team provisioning. Those actors have no selected product
project/team, no eagerly built Me and no reusable finite resource-read receipt.
Product mail/accounts and every ordinary resource route retain selected-team
admission. Preferences/local-avatar responses still require an admitted Me
before mutation. An organisation-purpose route retains its own subject/admin
and target-specific domain gate.

HTTP contracts: ordinary selected-context refusal is 403
`UOA_SELECTED_TEAM_REQUIRED`, distinct from source identity `UOA_ACCESS_REVOKED`.
The former joins the existing one-renewal client admission policy. Me uses
401 `REFRESH_REAUTH_REQUIRED` without a normal Me/bootstrap body. Its precise
reason survives the shared session reader. Every unauthenticated snapshot
withholds unproved content without calling generic expiry a membership
revocation. The admin withdraws Me and retires
the old content generation/disk before waiting for renewal; token/cookie remain
available to the canonical recovery coordinator. Existing captured-context
checks prevent a B mutation from replaying under recovered A.

Session issuance freshly proves UOA selected context before publishing a token
or Me. Refresh forgets refused remembered B, validates the canonical UOA-issued
source A and uses the existing A completion branch. A real upstream rotation's
new cookie is published before later proof: 503
`UOA_AUTHORIZATION_UNAVAILABLE` preserves it, while definitive source refusal
uses 401 `REFRESH_REAUTH_REQUIRED` and existing family retirement. Valid A is
never revoked merely because B was unauthorized. No local or arbitrary target
fallback, automatic membership policy, hierarchy migration or new UI is added.

Run the focused gate from the catalog, then API/admin/client-core scoped types.
The real-app rendered recovery evaluation must use actual AuthSessionProvider
and existing pageshow/startup restoration, hold renewal before A admission,
exercise 503 and late B completion, and never manually activate content or
invent a generation grant. Verification results remain pending until recorded.

UOA team picker entries come only from the actual UOA directory, including
flagged teams whose creator/member UOA lists. They keep external target IDs and
the UOA switching doorway; a missing/empty directory has no local-membership
fallback. Local-install entries remain local. Bound-team automatic-membership
markers, the create toggle and the profile all-org people claim are withheld;
existing team member-management doorways remain available instead. No strings
or new UI are introduced.

## Rendered recovery evaluation

Run local headless `pnpm --filter @nessie/admin test:e2e:selected-team-recovery`
with the worktree's fixed API/admin ports and optional
`SELECTED_TEAM_RECOVERY_EVIDENCE_DIR`. The runner uses the real product Projects
directory and AuthSessionProvider; only HTTP is synthetic. It never calls a
content activation function or manually grants a generation.

Both widths cover valid selected B remaining B, remembered B denied during real
persisted-pageshow restoration and startup, and resource selected-team refusal.
Renewal is held before source A proof: old B UI/disk/generation must retire while
the renewable credential remains. A held old B read cannot revive it. Source A
503 preserves the simulated rotated HTTP-only credential with no content; a
later real restoration retries. Definitive source 401 signs out. Only a successful
A SessionPayload can activate A, whose product reads remain separately held.
Unknown fixture routes and caught React exceptions fail the evaluation. This
browser proof does not establish real UOA/cookie rotation behavior; the API unit
and PostgreSQL gates own that boundary. Final rendered results are recorded below.

## First focused verification attempt

At source `68225fc197`, the selected-team gate completed with 106 passing, five failing and zero skipped tests (39/40 Turbo tasks). The new request admission, strict roster, rotating refresh and mutation replay controls passed. Four existing positive login fixtures supplied an invalid signing key and now reached fresh signed UOA authorization; the avatar fixture attempted to serialize FormData through a different fetch implementation. The fixtures now supply a real generated signing key and inspect the exact multipart file name, type and bytes. No authorization predicate was relaxed. The original complete failure log is retained in `docs/evidence/2026-10-16-menu-loading/SELECTED-TEAM/attempt-68225-focused.log`. That intermediate status is superseded by the final `577271dc23` proof below.
The same evaluation covers a generic expired Me 401 and waits for the old B
request's response completion or observed abort before its final no-revival
assertions. Existing team-doorway checks exercise the actual UOA picker target,
exclude a local-only supplemental team, and inspect the bound-team list/profile
membership doorway plus the existing create-team dialog without its local-only
automatic-membership switch. Captures wait for navigation/modal motion to settle
and reject horizontal page overflow. These are focused rendered checks, not a
new identity/membership policy or a broad migration evaluation.

The second attempt at `41da27eb26` completed 107 passing/four failing/zero skipped tests: the multipart assertion passed, but the four login positives exposed another fixture transport gap. Overriding runtime facade exports did not replace the internal pinned transport captured by real `readUoaOrgMe`. The fixture now injects the canonical pinned HTTP transport through the existing issuer authorization adapter, retains actual assertion signing and strict roster parsing, and verifies the issuer signed read. This intermediate attempt did not isolate a separate cold-recovery Me freshness read; the final fixture correction below supersedes that count. The complete second log is retained alongside the first. That intermediate rerun status is superseded by final `577271dc23`; unchanged client-core 19 and admin 28 passing cases are retained.

At `c6c17bc70`, all four previously refused login routes returned 200 after correct transport injection, but the new signed-read counter incorrectly also counted the separate existing access-token directory request (actual two vs expected one). The API attempt remained red (60/64, zero skips). The HTTP fixture now distinguishes and validates both real request modes, supplies the canonical `team_directory` display DTO alongside roster IDs, and counts only signed admission reads. No response or security assertion is removed. Full diagnostic log is retained.

## Startup retirement

A known unproved session is withheld before renewal even on a fresh document with no mounted query-cache listener. "Known unproved" means a server answer: a `401` or refusal of a bearer that was sent. A bearer whose own `exp` has passed is not sent to `/me` at all; startup renews it without withholding or retiring anything, because expiry is not a refusal and the renewal's answer decides. A return visit paints from its bearer-bound session snapshot only for a bearer that is not known unproved — renewable, unfenced, with a readable `exp` (fresh, due or expired; the latter two renew behind the paint) — and a refused or unauthenticated `/me`, or a definitive refresh `401`, behind it withholds or ends the session through the existing paths. The current expected credential's structural subject/org/team claims are used only to delete its exact existing origin-scoped product read snapshot. This does not verify a bearer or grant content. No other subject/team/origin snapshot, draft or credential is removed. Malformed/opaque hints do nothing. Explicit retirement also aborts the initial null generation, fencing pre-admission late work. The real browser startup failure is retained by the recovery evaluation; the corrected startup assertion passed in the final rendered run below.

## Complete synthetic upstream boundary

The fixture delegates every `readUoaOrgMe` to the real runtime implementation with only its canonical pinned HTTP transport injected. Identity, settings, the fourth request-scope argument, RSA signing, parsing and admission are preserved. Each case clears directory, cooldown and in-flight refresh state. A cold recovery performs one access-token directory GET, one signed issuance GET and one signed Me freshness GET; ordinary login performs the directory GET and signed issuance GET. The fixture verifies the signature, exact subject/epoch/active scope and both request modes, and supplies matching roster IDs, directory object rows and explicit empty invitations. Scoped invitation reconciliation is modeled rather than hidden behind a swallowed fixture exception. Final source `577271dc23` passed 64 API and 30 admin tests with zero skips and API/admin owner types.

## Rendered verification result

The default ALL evaluation at `6ef79cc9eab68fe98b70eb759f65b151f3834099`
passed 14/14 scenarios at 1280×800 and 390×844, with 50 original settled PNGs,
zero unknown fixture routes and zero caught React exceptions. The real startup
snapshot-retirement failure is retained separately; production repair
`878e8dedaf` passed the unchanged startup assertion. Eight held, pre-denial
admitted B reads actually completed HTTP 200; B UI/disk remained absent after
completion while A proof was still held. Resource 403, typed/generic Me 401,
source 401/503, valid B and actual UOA picker/settings doorways all passed.

See [the rendered evidence ledger](../evidence/2026-10-16-menu-loading/SELECTED-TEAM/rendered-proof/README.md)
for exact commands, package-output provenance, auth counts, per-image hashes and
limits. This is synthetic HTTP around the real application, not live UOA/cookie
rotation or production latency proof. Source401 frames prove signout/no product
content, not external sign-in availability. Historical partial results and the
separate two-case doorway preflight are not the accepted default ALL inventory.

## Saved agent data

Run `pnpm exec turbo run test:agent-data-boundaries --filter=@nessie/worker --filter=@nessie/api --filter=@nessie/memory --concurrency=1` with a migrated, isolated `DATABASE_URL`, `TZ=UTC` and the hosted test encryption ring. It checks stored prompt provenance, voice and stream access, document sharing, audit output, and checkpoint recovery and rotation. Run `test:selected-team-records` on the API for workflow samples, plans, locks, favorites and mailbox writes.
