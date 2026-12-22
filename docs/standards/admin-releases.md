# Admin release versions

The hosted admin uses [Semantic Versioning](https://semver.org/):
`MAJOR.MINOR.PATCH`. Its public contract is the browser/native admin experience
and compatibility with the API. Native installer versions remain independent.

Deployment from verified `main` automatically assigns the next patch number when
the admin bundle changes. The initial numbered release is `1.0.0`. For a new
feature, set `admin/release-version.json` to the next `MAJOR.MINOR.0`; for a
breaking change, set it to the next `MAJOR.0.0`. Commit that declaration with the
change. The deployment resets lower numbers to zero when entering that series.
An older branch declaration cannot move the deployed sequence backwards.
Bundle archive tests use their own release series, independent of this declaration;
a separate check verifies that the default bundle follows the declared series.

The declaration participates in the bundle identity. Tests, documentation,
API-only deployments that reuse the admin image, restarts and deployment retries
do not change an unchanged admin bundle's release number. Returning to a
previously deployed bundle retains its original number.
Public cache-controller scripts also participate in release identity, while
remaining outside the accepted runtime file inventory as required for worker
upgrades. A controller-only change therefore receives a new release number.

## Deployment allocation

The existing native cache hash remains the immutable bundle identity and
integrity boundary. `native-admin-bundle.mjs` writes the requested version base,
bundle hash and original version pointer into the image's archive seed. CI builds
and verifies those bytes without reserving a production version number.

After publishing the immutable objects and manifests, the nginx entrypoint runs
`number-admin-release.sh`. It allocates the human release number under `flock`
in the existing `nessie-admin-release-archive` volume. The atomically replaced
private ledger binds each hash to exactly one number. Concurrent blue-green
replicas share that lock; process termination releases it automatically. The
ledger commits before metadata, so a restart repairs interrupted publication
with the same number. A failed startup may reserve a number; it is never reused
for different bytes. Invalid state stops startup rather than resetting versions.

The container's `/.nessie-native-admin-version.json` adds `releaseVersion` to the
original descriptor. `/.nessie-native-admin/releases/<hash>.json` retains each
release's number for clients running an older accepted bundle. This metadata
does not modify verified HTML, JavaScript, manifests or their hashes, and does
not change the exact-image deployment gate. Back up the archive including its
private ledger; deleting it loses release-number history as well as repair bytes.

## Update and recovery

Desktop and older mobile shells use the shared update dialog. Current iOS and Android builds use [installed release notes](release-notes.md#ios-and-android). The shared dialog shows Current version and New version. A release
installed before numbering is labelled Earlier version; no numeric history is
invented. Discovery and metadata lookup never block first paint. Update and
Not now retain the existing download, verification and selection rules.
Show release notes opens the English entries added since the accepted release
inside the same centred, scrollable dialog, capped at 80% of the viewport.
All controls are translated. Every PR supplies a note; storage, required CI
enforcement and future grouped releases follow [release notes](release-notes.md).

When a query fails after its normal retries with an invalid API response,
network/JSON failure, missing endpoint, upgrade-required response or server
error, the admin checks for a different deployed release. It can reopen an
update previously declined by that document, explaining that updating may help
load content. The check is limited to once per minute and the recovery prompt
to once per candidate per document. Cancelling it keeps the current release.
Authentication, permission, validation, rate-limit and cancelled-request errors
retain their existing handling. A current client or unavailable version pointer
does not receive an update prompt. Ordinary browser tabs keep their existing
freshness behavior.

Focused checks and local browser journeys are listed in
[focused gates](../testing/focused-gates.md#admin-release-versions-and-native-updates).
