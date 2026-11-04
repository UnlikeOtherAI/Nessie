# Admission recovery

> Part of [Deployment Modes and Authentication](overview.md). The session
> contract it extends — the single-flight coordinator, refresh families — is
> [Authentication](authentication.md) §4.3b.

Request admission (`api/src/services/request-admission.ts`) judges the bearer
before any route runs, so a refusal answers every call the same bearer makes.
On 2026-10-11 one Safari session received `403` for every request — `/api/auth/me`,
channels, agents, billing, presence — while the same person was fine in
another browser; the client renewed only on `401`, so the app failed silently
until a manual reload. The client now answers each refusal through the one
session coordinator.

| Code | What refused | Client answer |
| --- | --- | --- |
| `UOA_ACCESS_REVOKED` | UnlikeOtherAI's live `/org/me` check of the bearer's UOA identity | One renewal, which re-binds the session with UnlikeOtherAI; if it is refused, or the renewed bearer is refused too, the session ends with "UnlikeOtherAI, the service you sign in with, couldn't confirm your access — sign in again" |
| `ACCOUNT_DEACTIVATED` | The person's membership of the organisation is deactivated | No renewal; the session ends with "your access has been turned off — ask an owner or admin, or sign in with a different account" |
| `ORGANIZATION_MEMBERSHIP_REQUIRED` | A UOA-bound organisation holds no membership for the person | No renewal; the session ends with "no longer a member — ask an owner or admin, or sign in again to open another organisation" |

- **One rule, in client-core.** `createAdmissionRecovery`
  (`packages/client-core/src/request-admission.ts`) decides; the admin's
  `useAdmissionRecovery` supplies the coordinator's own refresh and the
  session end. Concurrent refusals join the one renewal of the single-use
  refresh cookie, and a bearer that renewal minted is not renewed for a
  refusal until the API has admitted it (`AdmissionRecovery.admitted`, told by
  every successful response) — the cap that keeps a refused session from
  looping, while a refusal minutes later under an admitted bearer is a new one
  and gets its own renewal.
- **No renewal for a membership refusal.** Both are Nessie's own membership
  rows answering. A renewal would ask the same rows, and for a UOA sign-in
  the refresh's binding check would revoke the sign-in outright, so a reload
  after an owner reactivates the person could no longer simply resume it.
- **Every surface follows it.** Each API call
  (`ApiClientConfig.admission`), the startup and back/forward-cache
  `/api/auth/me` (`SessionSnapshot` `{ kind: 'refused' }`, no longer thrown
  into the restoration retry loop), and another tab's verification of a
  replacement bearer. A startup `/me` refusal first withholds whatever a
  return visit painted from its session snapshot (authentication.md, "a return
  visit paints from its session snapshot") and drops the snapshot, then
  recovers exactly as above. A call refused after the renewal has landed retries
  once with the current bearer instead of failing; its query's own retry would
  otherwise reuse the old client. Each response is correlated with the exact
  bearer its request sent, including simultaneous requests on one client: a
  delayed old refusal cannot retire the successor, and an old success cannot
  clear the successor's admission probation.
- **Ending is local, never a revocation.** A refusal that stands clears the
  tab's session (the account slot is kept) and sets `signedOutReason`; the
  sign-in screen states it in a notice (`.signin-notice`) above its Sign in
  button. The refused sign-in is left out of "Signed in on this device" —
  continuing as it would only bring the person back — and Sign in opens the
  provider's account chooser (the add-account flow), so "sign in with a
  different account" is a choice the screen really offers; signing in again as
  the same person retires the refused sign-in. A reload re-checks the kept
  sign-in once. A renewal the server itself refuses (`REFRESH_REAUTH_REQUIRED`)
  has already revoked that sign-in server-side.
- **An outage is not a refusal.** `UOA_AUTHORIZATION_UNAVAILABLE` (`503`) and
  a renewal that fails transiently leave the session untouched; restoration
  keeps its bounded retry. An unrelated `403` (`ORIGIN_FORBIDDEN`, a route's
  own refusal) never reaches recovery.
  UOA's `/org/me` `400` is an integration failure, including a failed fetch of
  Nessie's signed configuration; `408` and `429` are timeout/rate-limit
  failures. Admission answers these with `503`, even when UOA's production
  response omits its diagnostic code. They never count as revoked membership.
  The same configuration failure during token renewal retains the refresh
  family; explicit `INVALID_REFRESH_TOKEN` and `401`/`403` remain definitive.

## Verification

- `packages/client-core/test/request-admission.test.ts` — one renewal shared
  by concurrent refusals, the renewed bearer's refusal is final until it has
  been admitted, no renewal for membership refusals, outage and late-refusal
  handling, delayed old refusals and successes on the same client during renewal,
  and the `/me` mapping.
- `pnpm --filter @nessie/admin test:e2e:admission-recovery` (headless, local
  only, never in CI) — a member signs in through the real sign-in screen of a
  real API; UnlikeOtherAI's refusals are the admission's exact envelope
  answered at the browser, and deactivation is the real admission. Each case
  checks the renewal count, the reason on the sign-in screen, that no bearer
  request follows it for five seconds, that the refused sign-in is not offered
  as "Continue as …", and the way back in.
