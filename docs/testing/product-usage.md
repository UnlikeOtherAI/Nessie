# Optional Nessie product counts

Your settings → Profile contains **Help improve Nessie** only in a build with
an approved collector URL. The switch starts on for a fresh installation and
saves that default before collection begins. An explicit saved off choice is
preserved across reloads and upgrades. It belongs to this browser/app installation, separately for
QA and production; it is not a UOA profile or account preference.

`ProductUsageProvider` owns the signed-in lifecycle. It maps the existing
navigation surface registry to six fixed areas. The pure `ProductUsage` counter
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

The browser sends credential-free HTTPS, with no referrer, redirects, retry
queue or payload logs. Its shell supplies the platform; a mobile browser is
`web`, not inferred Android/iOS. Unknown native platform information waits for
the existing bridge. No Google SDK, secret, account/device identifier, URL,
title, content, precise location or user-agent field is added to the payload.
The collector derives country transiently from the connection IP and discards
it. It retains daily first-party totals for 395 days and exports only daily
totals to Nessie's separate GA property. Google event retention is two months;
aggregate reports may remain longer. Return buckets count opens, not users.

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
