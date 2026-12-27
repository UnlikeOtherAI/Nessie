# Optional Nessie product counts

Your settings â†’ Profile contains **Help improve Nessie** only in a build with
an approved collector URL. The switch starts on for a fresh installation and
saves that default before collection begins. An explicit saved off choice is
preserved across reloads and upgrades. It belongs to this browser/app installation, separately for
QA and production; it is not a UOA profile or account preference.

`ProductUsageProvider` owns the signed-in lifecycle. It maps the existing
navigation surface registry to seven fixed areas: Channels, Clients, Projects,
Dev, Docs, Admin and Search. The Finance mock adds no collector category;
financial prototype screens are excluded from area counts until a production
contract is verified with the collector. The pure `ProductUsage` counter
accepts only those areas and three named operations. Message-send, task-create
and document-create facades record their actual promise outcome; neither input
nor response content enters the counter. Retried operations count attempts,
not unique people. Open-ended areas have no invented completion or struggle
threshold. Failed operations provide the available friction signal.

Only the choice and last local date are stored. Pending counts stay in memory
for at most ten minutes and 100 rows, with per-row limits of 1,000 observations
or 3,600 seconds. Activity stops after fifteen idle seconds and while hidden.
Revocation, logout, a context switch and disposal clear pending data and abort
in-flight requests. A late operation completion cannot cross that boundary.
Storage failure keeps collection off and asks the person to save Off again;
if a prior enabled choice could not be overwritten, the message explicitly
warns that it may return after restart. Another tab's saved revocation applies
immediately. Already delivered aggregate totals cannot be removed per person.

The browser tab and phone app each keep the result of a failed save across
team and account changes. Each context still receives a fresh counter. An
unsaved Off blocks restoration of an old On until the person saves a new
choice or restarts the app or page. **Save Off again** retries only that
installation's choice. A successful retry clears the warning.

The browser sends credential-free HTTPS, with no referrer, redirects, retry
queue or payload logs. Its shell supplies the platform; a mobile browser is
`web`, not inferred Android/iOS. Unknown native platform information waits for
the existing bridge. No Google SDK, secret, account/device identifier, URL,
title, content, precise location or user-agent field is added to the payload.
The collector derives country transiently from the connection IP and discards
it. It retains daily first-party totals for 395 days and exports only daily
totals to Nessie's separate GA property. Google event retention is two months;
aggregate reports may remain longer. Return buckets count opens, not users.

## The phone apps without a page

`mobile/src/core/services/usage.ts` runs the same `ProductUsage` counter in the
native app. **Your settings → Profile → Help improve Nessie** shows its
switch and disclosures in SwiftUI and Compose. The areas
come from the same surface registry, by the address on top of the history.

- The shell sends the switch state to Profile through the native palette.
  Product counts stay off during a write. The app saves choices in tap order,
  and only the latest successful On can start collection. A new team waits for
  any previous write to finish before reading the choice.
- The choice is kept in the app's own storage, under the same key. The page
  kept it in the WebView's storage, which native code cannot read. An
  installation that was updated from such a version therefore starts off, and
  a fresh one starts on. An earlier version is recognised by the saved app
  language, which every version wrote; it is read before anybody can sign in.
- A touch inside a SwiftUI or Compose screen does not reach the counter.
  Opening another screen counts as one, so first actions and active seconds
  are lower than on the web and must not be compared with it.
- Messages, tasks and documents created in SwiftUI or Compose are not counted.
- React Native cannot refuse a redirect and sends its own user agent and no
  `Origin`. Check that the collector accepts such a request before a release.
- `EXPO_PUBLIC_PRODUCT_ANALYTICS_ENDPOINT` overrides the address, as
  `VITE_PRODUCT_ANALYTICS_ENDPOINT` does on the web. Development builds have
  none and count nothing.

## Configuration and release gate

`VITE_PRODUCT_ANALYTICS_ENDPOINT` defaults to the production URL. An explicit
empty value disables collection for an isolated development build. Only these exact values
are accepted (no trailing slash or query):

- QA: `https://unlikeotherai.com/_metrics-qa/v1/collect/nessie`
- Production: `https://unlikeotherai.com/_metrics/v1/collect/nessie`

The build input participates in Turbo's cache key. The admin document CSP
permits only these two collector paths. QA local verification uses the
collector-approved origin `http://127.0.0.1:5280`. Production intake and Google
export remain disabled. Before enabling, review the published disclosures and
translations, verify the collector accepts the intended hosted origins, and complete mobile
store data declarations for unlinked coarse location and product interaction.
The mobile Expo configuration and macOS bundle include those Apple privacy
manifest entries. These metadata changes require packaging verification;
store releases and console submissions are outside this change.

## Focused verification

Run `pnpm exec turbo run test:product-usage --filter=@nessie/admin --concurrency=2`
with `DATABASE_URL` and `TZ=UTC` exported as required by the workspace. These
tests use no database; do not infer database coverage. They cover default-on, saved off,
closed categories, actual operation outcomes, idle time, bounded memory,
revocation, restart, storage failure, date buckets, platform selection and
credential-free transport. Run translation, architecture and admin type gates.
The local browser journey and Before/After evidence are recorded with the PR.

For the refused-write regression, use intercepted storage and transport only.
Start with a saved On, refuse the next write and turn the switch off. Restore
storage access, switch teams without a reload and reopen Profile. Check that
sharing stays off, the warning remains and a flush sends nothing. Choose
**Save Off again**, leave with Back and return. Expect Off without a warning,
also after reopening the app. On both phone platforms hold an On write,
tap Off, change teams and release the write. Check that no counts leave and
the last saved value is Off. Repeat with a rejected first write and a build
without a collector. The latter shows no switch. The mobile core cases are in
`services-usage.test.ts` and `screen-actions.test.ts`.

## Verification on 24 October 2026

Maxis passed the 22 focused product-count tests, admin/workspace type checks
(25 Turbo tasks), translation validation, architecture checks and changed-file
ESLint. Four browser journeys covered desktop and phone in Nessie and Midnight
themes. The live QA run delivered eight HTTPS requests, all accepted with 204.
The tests exercise actual operation facades against synthetic API responses;
they do not use a database or claim production-account coverage.

The screen audit contains 12 Before captures from `5a8dae4ec6` and 54 After
captures from `fa9dedc300`. The later fixture waits for toggle animations to
finish and captures the bottom of the phone disclosure in every changed state.
It covers the settings entry, profile top, fresh default-on choice, disclosure,
failed persistence, retry, re-enabling, a new page, revocation and a second new
page. The existing profile above the new panel is unchanged.

On dictator, an unsigned sandboxed macOS debug bundle built successfully from
`35213bfd81`; its packaged privacy manifest passed `plutil` and matched the
source. The verification overlay omitted only the unavailable provisioning
profile. No package was signed, installed or distributed. Apple-only privacy
files are excluded from Windows/Linux build and release inputs, while shared
desktop configuration still selects those checks.

iOS packaging remains unverified: the existing ignored
`mobile/GoogleService-Info.plist` is unavailable in the verification checkouts,
and Expo prebuild requires it. The checked-in Expo privacy configuration is
present; this is not evidence of an iOS build or store submission. Physical
mobile runtime, store-console declarations and processed Google reports were
not verified. Production collection/export are controlled separately by the
collector deployment.
