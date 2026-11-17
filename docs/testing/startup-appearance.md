# Startup appearance and native account pictures

Shell startup now reads `GET /api/shell/boot` for the admitted account,
organisation, themes, billing access, tenant-team answer and helper pilot. The
public host lookup runs beside it. The boot answer seeds the existing facade
keys before appearance mounts; billing and pilot observers copy their fresh
seed into each new team client. Session and team retirement still fence late
answers. Sign-in, refresh and team/account changes prepare a boot answer before
the session coordinator applies the candidate session. A verified cross-origin
handoff leaves immediately and boots on the destination after redeeming its proof.

Boot has no second way in. The deploy script rolls the API out before the admin,
so a bundle never meets an API without `/api/shell/boot`, and a boot that fails
is a failed start: the client does not read `/api/auth/me` instead.

A browser fixture therefore has to answer boot. One that answers the shell's
reads one by one gets the server's composition from its own answers:
`admin/e2e/navigation/lib/shell-boot-composer.mjs`, installed on every context
`launchBrowser` opens and on every browser a suite launches for itself
(`withShellBoot(await chromium.launch(…))`, or `composeShellBoot(context)` for a
persistent context). It asks the fixture for `/api/auth/me` and the five
member endpoints, takes `shellBootFixture`'s value for a member the fixture does
not answer, refuses in boot what the fixture refuses, and applies the server's
billing hold. It never replaces an answer: a fixture or a real API that answers
boot, with data or with a refusal, is passed through. A fixture that replaces
`fetch` inside the page and answers every address itself never reaches it, so it
answers boot with `shellBootFixture` beside its `/api/auth/me` answer (see
`e2e/agent-setup/fixture-server.ts`, which also passes the organisation its
API-client stub holds). A new suite launches through `launchBrowser`.

When payment access is held, boot still returns `me`, `organization` and
`billingAccess`. It omits `themes`, `tenantTeam` and `siteAgentPilot`, with each
endpoint's `402 BILLING_ACCESS_REQUIRED` answer under `refusals`. Those operations
do not run. Their facade keys receive the same error without another request.
An explicit built-in theme can paint the billing hold; an inherited or uploaded
theme keeps the existing neutral appearance/retry surface when its catalogue is
refused. The browser fixture covers both states.

`me` remains required. Other reads can fail independently: boot omits that
member and seeds its endpoint refusal into the existing query. Known failures
use the endpoint's shared mapper. Unknown faults use the same log, generic 500
and Sentry reporting function as the global error handler, with the boot request
id and the member's endpoint. A failed helper read therefore leaves the page
usable. The API regression compares the standalone and composite failure,
checks one report and one log entry, and rejects private error text in the DTO.

`pnpm --filter @nessie/admin test:e2e:shell-boot` holds the boot answer on a
cold desktop and phone load. While held, it asserts that boot is the only
authenticated request and that the Agents screen has not mounted. Once released,
the screen must render with the live account theme and none of the six individual
endpoints may be requested. Other authenticated content answers remain held until
the first rendered frame, proving they are not prerequisites for it. This fixture
counts browser requests; it does not
establish database or UOA call counts.

For integrated verification, build the production admin with a relative API
base (`VITE_API_BASE_URL` empty), then run `test:e2e:shell-boot` with
`NAV_E2E_ADMIN_MODE=preview`. Unset that mode for the existing development-server
journeys: `test:e2e:startup-appearance`, `test:e2e:session-team-recovery`,
`test:e2e:selected-team-recovery`, `test:e2e:tenant-handoff`,
`test:e2e:startup-snapshot`, `test:e2e:tenant-org-address`,
`test:e2e:landing-entry` and `test:e2e:app-auth-recovery`. All commands run through
`pnpm --filter @nessie/admin <task>` and accept `CHROMIUM_PATH`.
Set `NESSIE_API_PORT`/`NAV_E2E_API_PORT` to the assigned API port and
`NESSIE_ADMIN_PORT`/`NAV_E2E_ADMIN_PORT` to the admin port. Landing entry also
needs a free `NESSIE_LANDING_ENTRY_WEB_PORT` for its real website server.

Evidence paths stay outside the checkout: `NESSIE_SESSION_TEAM_EVIDENCE`,
`SELECTED_TEAM_RECOVERY_EVIDENCE_DIR`, `NESSIE_TENANT_HANDOFF_EVIDENCE`,
`NESSIE_STARTUP_SNAPSHOT_EVIDENCE`, `NESSIE_TENANT_PATH_EVIDENCE`,
`NESSIE_LANDING_ENTRY_EVIDENCE` and `NESSIE_APP_AUTH_EVIDENCE`. Startup appearance
already writes under the person's home directory. These controlled HTTP suites
do not establish database or live UOA coverage; the API focused gate needs its
migrated throwaway `DATABASE_URL` and test encryption ring.

`pnpm --filter @nessie/admin test:e2e:startup-appearance` is a local, headless
journey. It runs the real providers and router with a renewable fixture session
snapshot whose old theme and font size disagree with the live account. The
snapshot uses the real schema and token-bound marker; it never authenticates
to a real account. UI checks stay out of CI.

The local `test:ui:site-agents` gate also restores the login page with browser
Back after an SSO attempt. Repeated refresh refusals must settle as signed out,
leave the sign-in button enabled and never launch another authorization.

The journey holds `/api/shell/boot`. It checks these startup states:

- A saved account snapshot and global theme names cannot mount screens while
  the live session is unresolved. Screen-data calls wait behind appearance.
- Authenticated appearance reads start after session reconciliation, so a
  returning display snapshot cannot start requests for a stale account/team.
- Appearance resolves from the boot answer before content mounts. Team defaults
  and uploaded themes use the catalog; an organization palette uses the
  organization response from that same answer.
- A removed uploaded choice resolves through the current team default and
  waits for organization metadata when that default is the organization
  palette. It cannot briefly mount the built-in fallback while that read waits.
- A transient boot outage retries without painting a guessed theme or clearing
  the session. A refused required theme keeps the neutral waiting/retry surface.
- An account without a choice inherits the team default. An old browser name
  and reading size do not generate preference writes onto that account.
- Every rendered content frame has the correct theme and reading size. A
  Czech account mounts after its catalog is ready, without an English page
  appearing first. Later explicit language changes retain the current screen.
- The authenticated UOA SVG relay reaches `nessie:account` as image bytes;
  document-local blob URLs never cross into native rendering.

The blocking `boot-theme.js` selects only the pending state. Its neutral tokens
live in `styles.css`, light or dark with the system's setting, and are the
same ones the waiting card wears at all times
([one waiting surface](../standards/team-hosts.md#one-waiting-surface)); `ThemeProvider` resolves the live account and the required
appearance reads, writes the complete CSS in a layout effect, then mounts its
children. Account/team transitions use the same boundary. Warm session snapshots
remain useful display hints; they cannot publish a provisional theme before
their live reconciliation completes. Session restoration retains its automatic
network-outage/online retry and does not discard a stored session to recover.

Font size is applied before paint from the account preference (or its default),
not imported from another account's global cache. Theme picks made explicitly
while signed out use a separate pending key and transfer only once to the
account that accepts them. Palette previews never write the saved palette cache.

Accepted native admin releases retain their existing immutable bundle and
Update/Cancel contract. This change does not clear caches, mix boot scripts
between releases, or silently accept an admin update. Updated web behavior
requires accepting the corresponding admin release inside a cached wrapper.

Run the ordinary admin and mobile tests through Turbo with `DATABASE_URL`
exported, plus their lint/typechecks. Native avatar unit coverage includes
personal PNG/JPEG/WebP/SVG data URIs and leaves theme marks under the original
bounded PNG-only contract. Inspect the actual native account control after
installing a new mobile bundle: successful bridge serialization alone does not
prove that the native image rendered.

`pnpm --filter @nessie/admin test:e2e:tablet-account-help` opens the native
tablet account doorway with Page assistant already docked. It checks that the
Sign out row receives taps above the rail, the language control is usable,
Escape closes the menu, and the helper stays open. Wide and narrow iPad widths
retain the main sidebar and omit the replaced web top bar. The local
`TABLET_ACCOUNT_BASELINE=1` mode records the matching base state; it is not a
passing regression check. Startup screenshot capture uses
`STARTUP_APPEARANCE_EVIDENCE=before|after` with the live session held and all
appearance reads released, so only the unresolved-account state differs.
