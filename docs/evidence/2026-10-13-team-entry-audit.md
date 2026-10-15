# Team-entry audit — issue #1160 — 2026-10-13

Scope: the current **Silent team-entry failure** residual in
[issue #1160](https://github.com/UnlikeOtherAI/Nessie/issues/1160).
Source investigation began at `95fe699a3`, then incorporated integration base
`79471838d`. The integration run reported deployed baseline `158cf610f`.
No production configuration, membership, permissions or credential contents
were changed or inspected.

## Production reproduction

An owned fresh Codex in-app browser tab using the existing signed-in session
opened `https://app.nessie.works/channels` as Ondrej Rafaj in KiloMayo. The
selected team's Channels and Personal Assistant were reachable there.

1. Open `https://kilomayo.nessie.works/channels` in that same tab.
2. The tenant shows the `kilomayo` heading and ordinary **Sign in** button.
3. Select **Sign in**. The canonical `/login?return=…` opens.
4. Canonical startup restores its session and automatically returns to the
   same tenant **Sign in** page.

The API-validation agent independently reproduced the preceding team-picker
sequence from UnlikeOtherAI: select KiloMayo, arrive at tenant Sign in, then
take the identical sign-in round trip. The canonical origin subsequently
opens KiloMayo. The server-side team selection therefore completed while
destination-origin restoration did not.

No credential prompt, CAPTCHA, new permission grant or product access denial
was observed. Browser storage and credential contents were not read. The
available browser tool exposes console logs but no network inspector; exact
live refresh statuses and cookie selection were not measured.

## Confirmed source gap and repair

Modern sign-ins mint an account slot and retain their family in
`nessie_refresh_<slot>` at the shared API origin. The bearer-bound selected
slot lives in origin-local `localStorage`. A fresh tenant knows neither value,
so startup sends no slot header and refresh selects only the legacy
`nessie_refresh` cookie. Neither team-picker document navigation nor the
canonical return previously transferred the selected sign-in.

This is an ordinary browser origin boundary; the source defect does not depend
on a special IAB isolation rule. The precise production cookie failure remains
an inference from the source, consistent with the independent UI reproductions.

The repair adds a purpose-separated 60-second server proof bound to destination
origin, account slot, user, session, refresh family and revocation generation.
Issuance requires the exact selected cookie and admitted human bearer, then
uses the existing UOA host/membership disclosure gate for tenant destinations.
Redemption requires the same live cookie family and current authority, and
uses ordinary UOA refresh/completion. The host gate still performs live team
admission before showing any tenant content. No access or refresh token,
identity/profile store, new grant or guessed account is introduced.

The proof travels only in a fragment. Startup awaits replacement through the
shared router before redemption, preserving the original route/query/anchor.
Invalid proof restoration fences ambient auth and cannot wake an unrelated
saved account. Native shells retain their existing navigation and cookie-slot
persistence; the browser mint is skipped there.

The former tenant-org-address fixture seeded a bearer on every origin through
`context.addInitScript`, masking this boundary. The new fixture seeds source
storage only and holds two modern HttpOnly API cookies. Its negative case
deliberately gives the destination another saved account and proves it is
never read, refreshed or displayed after refusal, including after reload.

## Verification

All local checks ran on Windows Maxis in the assigned auth worktree.

- Focused `test:tenant-handoff` Turbo gate: **56 tests passed** (29 API,
  27 admin), zero skips, including explicit selected-cookie writes and native
  navigation compatibility.
- Existing API `test:auth-refresh` Turbo gate: **53 tests passed**, zero skips,
  including real Postgres rotation/replay, family revocation and issuance
  races on the run's dedicated migrated database.
- Full admin unit suite through Turbo: **2,546 tests passed**, zero skips,
  after incorporating the integration branch's managed-board source assertions.
- Final API/admin typecheck closure: **40 tasks passed**.
- New local headless `test:e2e:tenant-handoff`: **six scenarios passed** at
  1280 and 390 pixels, including source-only destination storage, two accounts,
  one redemption under StrictMode and awaited fragment cleanup before fetch.
- Settled desktop switch, phone return and refused phone sign-in screenshots
  were visually inspected. The curtain is awaited before capture.
- Existing local headless `test:e2e:tenant-org-address`: **24 scenarios
  passed**, including portals, cold links, rejected lookups, one-team recovery
  and target-address recovery.
- Final scoped ESLint, test-glob discovery and `git diff --check` passed.
- Independent integration and API-agent security reviews confirmed the
  cookie/account/family boundaries, target membership gate and awaited router
  cleanup. The implementation remained confined to this confirmed residual.

Evidence images live outside the checkout under the run's durable visualization
directory, in `tenant-handoff/` and `tenant-org-address/`. Proofs and credential
contents are absent from screenshots and evidence. Local browser fixtures
called no live provider and made no customer configuration or access changes.

The repair was verified against local fixtures; it has not been deployed or
replayed as a production fix in this audit. This is focused team-entry evidence,
not completion of the full agent-capability guide or the full CTO acceptance.
