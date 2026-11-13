# Startup appearance and native account pictures

`pnpm --filter @nessie/admin test:e2e:startup-appearance` is a local, headless
journey. It runs the real providers and router with a renewable fixture session
snapshot whose old theme and font size disagree with the live account. The
snapshot uses the real schema and token-bound marker; it never authenticates
to a real account. UI checks stay out of CI.

The local `test:ui:site-agents` gate also restores the login page with browser
Back after an SSO attempt. Repeated refresh refusals must settle as signed out,
leave the sign-in button enabled and never launch another authorization.

The journey holds `/api/auth/me`, `/api/themes` and organization metadata
independently. It checks these materially different startup states:

- A saved account snapshot and global theme names cannot mount screens while
  the live session is unresolved. Screen-data calls wait behind appearance.
- Authenticated appearance reads start after session reconciliation, so a
  returning display snapshot cannot start requests for a stale account/team.
- A live explicit built-in theme does not wait for the theme catalog or
  organization metadata. Team defaults and uploaded themes require the catalog;
  an organization palette requires the organization response.
- A removed uploaded choice resolves through the current team default and
  waits for organization metadata when that default is the organization
  palette. It cannot briefly mount the built-in fallback while that read waits.
- A failed required theme read leaves the neutral waiting/retry surface. Retry
  recovers without painting a guessed theme or clearing the session.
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
