# Publishing direct downloads

Pushing a protected `vMAJOR.MINOR.PATCH` tag at the current `main` commit runs
the **Publish Direct Downloads** workflow. It verifies the source, builds all
downloadable clients from that exact tag, then creates the GitHub Release only
after every platform has passed its release gate.

## Edge builds from main

Between releases, the **Windows Edge** workflow (`.github/workflows/windows-edge.yml`)
keeps the newest signed Windows build of each component on GitHub. A merge to
`main` that changes what a component is built from rebuilds it, signs it and
replaces that component's rolling pre-release; a component whose inputs did not
change keeps its current build and gains no new version.

| Component | Rolling pre-release | Assets |
| --- | --- | --- |
| Nessie Desktop | [`desktop-edge`](https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie/releases/tag/desktop-edge) | `Nessie-Windows-Setup.exe`, `Nessie-Windows.msi` |
| Nessie Computer | [`executor-edge`](https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie/releases/tag/executor-edge) | `Nessie-Executor-Windows.msi` |

Asset names are stable, so
`https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie/releases/download/desktop-edge/Nessie-Windows-Setup.exe`
is always the newest edge desktop installer; each asset has a `.sha256` beside
it, and the release notes name the version, commit and workflow run.

- **What counts as a change** is `scripts/release-components.mjs`: the desktop
  is rebuilt for `desktop/`, `assets/` and everything the executor is built
  from, because it carries the executor runtime; the executor for `executor/`,
  the workspace packages its runtime bundles, the lockfile and the Windows
  build workflow. Each component is compared with the commit its edge tag
  points at — the build currently published — so a failed run is retried by
  the next one, and a re-run of an older run never replaces a newer build.
- **Versions** are `MAJOR.MINOR` from the component's manifest
  (`desktop/src-tauri/tauri.conf.json`, `executor/package.json`) with `main`'s
  first-parent commit count as the build number, so every build installs over
  the previous one. Change `MAJOR.MINOR` in the manifest; never the build.
- **Signing** happens in the `windows-signing` environment, which deploys only
  from `main` and needs no approval, so no merge waits on a person.
- **Edge builds do not self-update** (they carry no direct updater): install the
  next one over the last. Runs never overlap and are never cancelled; a newer
  push waits for the running build, and only the newest waiting run is kept.

How edge and stable releases fit together per component — and why this is the
monorepo convention rather than one release of everything — is
[the component release model](plans/2026-09-26-component-releases.md).

## Published assets

- `Nessie-macOS-Apple-Silicon.dmg` and `Nessie-macOS-Intel.dmg` — Developer ID signed,
  notarized and stapled macOS installers.
- `Nessie-Windows-Setup.exe` and `Nessie-Windows.msi` — Windows desktop
  installers, Authenticode-signed by UnlikeOtherAI s.r.o.
- `Nessie-Executor-Windows.msi` — the standalone Windows executor (service and
  tray), signed by the same publisher.
- `Nessie-Linux.AppImage` and `Nessie-Linux.deb` — Linux desktop packages.
- `Nessie-Android.apk` — signed Android internal-distribution build.
- `SHA256SUMS` — SHA-256 digests for every downloadable asset.
- `latest.json` — signed release metadata for desktop update checks and the
  direct Android APK handoff.

The stable asset names power downloads under `/releases/latest/download/` for
people signed in to the repository, and name the public copies (below).
Mac is two assets because its packaged Node executor runtime must match the
processor architecture. Each Android release must increase `versionCode` and
publish a signed `Nessie-Android.apk` before the shared download link is updated.

## Public downloads

**Every release's installers go to Cloudflare.** This repository is private, so
a file on its GitHub releases answers 404 to anyone signed out. The public copy
is a Cloudflare R2 bucket, `nessie-downloads` (account
`f663dc9a9088541e208e8145fcb74107`, Western Europe), served at
`https://downloads.nessie.works`. The download page,
[nessie.works/download](https://nessie.works/download), offers what that bucket's
manifest lists and nothing else, so a build that is not published there does
not exist for a visitor.

### Layout

Local dictation uses one catalogue at `/models/catalog/v1.json`. Each logical
model carries its supported engine formats. Qualified mobile files use immutable
`models/<model-id>/<conversion-revision>/` folders in R2. Desktop files use
`/models/speech/<sha256>/model.gguf`; the dictation Worker streams the pinned public
Hugging Face artifact. Every client verifies size and SHA-256. Model files are
outside the installer release manifest. See [catalogue maintenance and deployment](testing/dictation-library.md#catalogue-refresh-policy)
and [mobile model publication](testing/local-dictation.md).

| Address | What it is | Cached for |
| --- | --- | --- |
| `/desktop/<version>/<asset>` | One folder per Nessie Desktop version. A published version is never replaced: the publisher refuses a different file under a name that is already there. | A year, immutable |
| `/desktop/<version>/<asset>.sha256` | The file's SHA-256, beside it. | A year, immutable |
| `/desktop/latest/<asset>` | The newest published copy of each asset, for a link that must not change, such as one in a README. A browser may keep it for up to four hours. | Minutes at the edge |
| `/releases.json` | The manifest. | One minute |
| `/` and `/index.html` | No object: a Cloudflare redirect rule on the `nessie.works` zone (phase `http_request_dynamic_redirect`) answers 301 to [nessie.works/download](https://nessie.works/download), the one download page. | Browser default for 301 |

Asset names are the stable names the release workflows stage
(`Nessie-Windows-Setup.exe`, `Nessie-macOS-Apple-Silicon.dmg`, and so on).
`scripts/downloads-manifest.mjs` lists them with the slot each one fills, and
its test fails when a workflow renames one.

### The manifest

`releases.json` has one entry per product, `desktop` and `computer`:

- **`downloads`**: one entry per file, with its `slot`, `version`,
  `publishedAt`, `name`, `url`, `size` and `sha256`. A slot is a button on the
  page: `mac-arm64`, `mac-x64`, `windows-x64`, `windows-x64-msi`,
  `linux-x64-appimage`, `linux-x64-deb` or `linux-x64-rpm`. A file with no slot,
  such as a localized MSI, is published and listed with its checksum but has no
  button of its own.
- **`releases`**: the ten newest releases, each with its `version`, `channel`,
  `publishedAt`, `commit`, `platforms` and up to twelve plain lines of `notes`.

Each slot holds the newest build published for it, so platforms move
independently: a Windows edge build does not hide the Mac build of an earlier
release. A release takes a slot only when nothing published later holds it, so
re-running an old release changes nothing. The order is by publication time,
not version number, because the first stable release follows edge builds whose
build number is higher.

The page offers a file only when its slot is present and says "Coming soon"
for Mac or Windows otherwise. Publishing a platform's first build is what puts
it on the page; no website release is involved. The page follows a manifest
address only to this bucket and to Nessie Computer's public releases.

Nessie Computer is released from its own public repository, so its files stay
there. The manifest records the newest published release's stable-name assets
at their versioned addresses, with the digest GitHub reports for each.

Release notes come from what already exists. Nessie Desktop's are the titles of
the `system` release-note entries (`admin/release-notes/`) merged since the release the
manifest already holds, from the merges that changed what the desktop is built
from, by the same rule that decides an edge rebuild. Nessie Computer's are the
opening paragraph of its GitHub release.

### Publishing

The **Publish Downloads** workflow (`.github/workflows/publish-downloads.yml`)
runs `scripts/publish-downloads.mjs`:

- **A `v*` release publishes itself.** `release.yml` calls the workflow once its
  GitHub Release exists.
- **An edge build is published on request**, because edge builds do not update
  themselves and a person should decide when the public Windows download moves:
  `gh workflow run publish-downloads.yml -f release_tag=desktop-edge`.
- **Nessie Computer is recorded four times a day** and on any dispatch
  (`gh workflow run publish-downloads.yml`). A run that finds nothing new writes
  nothing.

It needs the repository variable `CLOUDFLARE_ACCOUNT_ID` and the repository
secrets `R2_DOWNLOADS_ACCESS_KEY_ID` and `R2_DOWNLOADS_SECRET_ACCESS_KEY`: the
S3 key of a Cloudflare API token named "nessie-downloads publish (GitHub
Actions)", which can read and write objects in the `nessie-downloads` bucket
and nothing else. The key's id is the token's id and its secret is the SHA-256
of the token's value. The script reaches the bucket at its S3 address with that
key, because Cloudflare's own object API accepts only a permission over every
bucket in the account.

The same script publishes by hand, from a checkout with the installers in a
folder:

```sh
# Download the desktop-edge release assets from https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie/releases/tag/desktop-edge into ./assets
node scripts/publish-downloads.mjs desktop --assets assets --version <version> \
  --channel edge --commit <sha> --published-at <UTC instant> [--dry-run]
node scripts/publish-downloads.mjs computer [--dry-run]
```

It reads `CLOUDFLARE_ACCOUNT_ID` from the environment with either the bucket's
key (`R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`) or an account credential
(`CLOUDFLARE_API_TOKEN`, or `CLOUDFLARE_EMAIL` with `CLOUDFLARE_API_KEY`), and
prints none of them. `--dry-run` needs no credential and prints the manifest it would
write. It uploads each versioned file, checks that it answers publicly with the
right size, moves `latest`, and writes the manifest last, so the manifest never
names a file that is not there. Before publishing by hand, check what the
workflows check: the source revision, each file's SHA-256 against the release's
`.sha256`, and its Authenticode signature or notarization.

The bucket answers `GET` and `HEAD` from any origin. The website's
Content-Security-Policy (`infrastructure/docker/web-nginx.conf`) allows it to
read the manifest. `downloads` is a reserved host label
(`api/src/services/tenant-host-parser.ts`), since its DNS record sits in front
of the tenant wildcard. The manifest rules are tested by
`node --test scripts/downloads-manifest.test.mjs` in CI, and the page's by
`web/test/download.test.ts`.

## Automatic updates

**No update feed is served today (checked 26 December 2026).** The updater reads
`latest.json` from build1, which is offline, and the public GitHub repository has
no release that carries one. The installers on nessie.works/download are edge
builds, which have no updater. A failed check shows nothing, so the app keeps
working. To bring updates back, publish a signed `latest.json` and the archives
and signatures it names at an address anyone can read, then put that address in
`desktop/src-tauri/tauri.direct-updater.conf.json`, its test in
`desktop/src-tauri/src/lib.rs`, `scripts/release-metadata.mjs` and
`mobile/src/config.ts`. `scripts/publish-downloads.mjs` uploads installers only;
it does not upload `latest.json`, `.sig` files or the Mac `.app.tar.gz` archives.

Only direct downloads participate in this mechanism. The direct macOS DMGs,
Windows **NSIS** installer, and Linux **AppImage** compile Tauri's updater with
an immutable GitHub Release endpoint and a compiled public signing key. At
startup, Nessie offers **Update now**, **Skip this version**, or **Remind me
tomorrow**. A skipped or deferred version never suppresses a newer version.
Those choices are stored in the native app-data directory, not the hosted
admin's browser storage, so clearing website data does not reset them.
The updater verifies Tauri's detached signature before it installs anything;
the hosted admin cannot select an update URL.

The Windows MSI and Debian package deliberately remain installer/package-manager
managed, rather than attempting to update an installation they do not own.

The direct Android APK follows the equivalent safe native flow: on startup it
checks `latest.json` by Android `versionCode`, then offers the same three
choices. **Update** opens the official signed APK in Android's package installer,
where Android asks the person to confirm the replacement. It never silently
installs a package. The direct Android build sets
`EXPO_PUBLIC_RELEASE_CHANNEL=direct`; a future Play build must set it to
`store`, so Google Play handles its updates. The Android-only prerelease has no
`latest.json`, so this first public APK is installed or updated from its GitHub
download link until an all-platform stable release publishes update metadata.
The Mac App Store build also omits the `direct-updater` Cargo feature and its
native commands, not merely the popup. It alone enables the `app-store`
feature, which tells the hosted admin to show no purchases (see
[customer billing](standards/customer-billing.md#app-store-apps-sell-nothing)).

## Required GitHub configuration

The macOS and Android jobs run in the `direct-download-release` environment.
It must require a release-owner approval and allow deployment from the `v*`
tag pattern only. Scope its secrets to maintainers who can cut a release. It
needs:

| Name | Type | Purpose |
| --- | --- | --- |
| `NESSIE_ANDROID_KEYSTORE_BASE64` | environment secret | Base64 of the dedicated Android app signing keystore |
| `NESSIE_ANDROID_KEYSTORE_PASSWORD` | environment secret | Keystore password |
| `NESSIE_ANDROID_KEY_ALIAS` | environment secret | App signing key alias |
| `NESSIE_ANDROID_KEY_PASSWORD` | environment secret | App signing key password |
| `TAURI_SIGNING_PRIVATE_KEY` | repository secret | Persistent key for signing direct desktop update artifacts |
| `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | repository secret | Password protecting the Tauri updater private key |

Windows releases fail closed unless Azure Artifact Signing succeeds. The
`nessie-github-signing` managed identity has only the Artifact Signing signer
role, uses no client secret, and trusts exactly two immutable OIDC subjects of
this repository: the `direct-download-release` environment, where a release tag
signs behind a release owner's approval, and the `windows-signing` environment,
which deploys only from `main` and signs the edge builds below without one. The
repository variables named in [Windows Desktop](running-the-apps/windows-desktop.md)
select the Azure account/profile and pin its durable profile EKU and subject;
the release workflow requires signed output.

The Tauri updater key is independent of both Developer ID and Authenticode
credentials. Its public key is checked into
`desktop/src-tauri/tauri.direct-updater.conf.json`; the private key and password
are repository secrets because the reusable Windows workflow needs them. Keep a
recoverable owner-controlled backup of that key: losing it prevents every
already-installed direct desktop client from accepting future releases.

Mac direct downloads use the shared Developer ID setup and inside-out signer.
The desktop producer is `desktop/scripts/build-signed-macos.mjs`; the standalone
executor retains its own DMG producer. Both refuse missing credentials before
building an installable image. Homebrew casks and the WinGet executor manifest
are generated from verified installers and attached as
`package-manager-manifests.tar.gz`. Setup, native checks and submission steps:
[package distribution](releasing-executor-packages.md).

The Android build runs Expo prebuild and Gradle on the GitHub runner. It does
not use Expo Cloud or an Expo account. The signing key is backed up outside Git
and supplied to the runner by the protected environment. The workflow checks
the certificate fingerprint recorded in [the signing standard](standards/build-and-release.md#android-signing).
The new Android package is `com.unlikeotherai.nessie`; old `com.km.nessie`
installs are a separate app and cannot be updated in place. Play distribution
is pending; its app signing key must be set to this same key before the first
Play release so GitHub APK and Play installs can update each other.

## Versioning

`v0.0.1` already exists as an immutable tag for source that is no longer the
current `main` commit, so the release preflight deliberately rejects it. Use
`v0.0.2` for the first published GitHub direct-download release instead of
rewriting that tag. The desktop and Android applications already have
independent internal version tracks; the workflow records those exact values in
its release notes rather than mislabelling either binary. Future app-version
changes must stay explicit: the direct desktop version must be valid SemVer and
strictly greater than the version in the latest published `latest.json`, while
Android `versionCode` must increase for every installable update. The release
metadata check rejects a desktop downgrade or repeat before a platform build
begins.

## Before tagging

1. Merge the release commit into `main` and ensure its normal CI is green.
2. Confirm the `direct-download-release` secrets above are configured. The
   protected **Direct-distribution credential gate** lists every missing name
   before any platform build begins.
3. Create and push the annotated tag, for example `git tag -a v0.0.2 -m
   "Nessie v0.0.2"` followed by `git push origin v0.0.2`.
4. Approve the protected environment if configured. The release becomes public
   only after the Mac, Windows, Linux, and Android gates all pass.

iOS is intentionally not part of this workflow: its button stays marked
**Coming soon** until an App Store release is available.

The CLI has its own `executor-v*` candidates and signed APT/RPM repositories; see [package distribution](releasing-executor-packages.md).
