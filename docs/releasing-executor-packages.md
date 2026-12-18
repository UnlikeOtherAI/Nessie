# Executor package distribution

Standalone source and candidate builds now live in
[`UnlikeOtherAI/nessie-computer`](https://github.com/UnlikeOtherAI/nessie-computer).
Nessie's `executor/` directory is a pinned submodule. Initialize it before a
build; make standalone changes and release candidates in the public repository.
The instructions below describe existing package formats; the extraction and
automatic-update rollout remains in progress under
[the migration plan](plans/2026-11-05-executor-public-repository.md).

The public installation home is [Install Nessie Computer](https://nessie.works/docs/executor-setup),
linked from the website's documentation navigation and executor guide.
The [README](../README.md) links there and to the
[repository installation guide](running-the-apps/executor-cli.md).
Those pages use the final package names and commands.

## Package contract

The public installation instructions use downloadable packages from
[`nessie-computer` Releases](https://github.com/UnlikeOtherAI/nessie-computer/releases).
Mac DMGs install the menu bar app and, after helper approval, the
`nessie-computer` command. Windows MSIs install the tray app and command.
Linux DEB/RPM packages include that command and systemd user services.
`nessie-executor` remains an installed compatibility alias and package identifier.

Homebrew, WinGet and `packages.nessie.works` are publication mechanisms described
below, not currently provisioned installation channels. Do not advertise their
commands until the published manifests and actual installs have been verified.

Linux targets Debian 12+, Ubuntu 22.04+ and Fedora. Rocky Linux 9 and AlmaLinux
9 lack the required `webkit2gtk4.1` dependency for local Settings and are not
supported RPM targets. The official Node 22 runtime has a glibc 2.28 baseline; the release
workflow builds the Rust helper with musl and Go guest tools with CGO disabled.
The package declares glibc 2.31 or later. No Linux Homebrew formula is offered:
the executor's Linux trust boundary requires administrator-owned files under
`/usr/lib`. Both native packages install the identical payload there.

Linux payloads use `/usr/lib/nessie-executor/releases/<manifest-sha256>` with
readonly release contents. The public CLI selects that exact release's native
launcher, which executes its verified Node file descriptor and bundled entry.
`current` is a convenience symlink, not execution authority. Post-install invokes
only that trusted native helper to establish the persistent root-owned
`/var/lib/nessie-executor/custody-admission.lock` inode. This lock and public root
runtime journals are durable state outside package contents: upgrades verify the
existing inode and uninstall never removes it. Existing runtimes retain their
creation release; an unavailable or old release requires a supported restart.
The [managed custody contract](executor-protocol/managed-runtime-custody.md)
states the native process inventory and elevated-runtime limits.

Package-manager manifests reference immutable release assets and their exact
SHA-256 digests. Never point a Homebrew formula, cask or WinGet manifest at
`latest`, `desktop-edge` or `executor-edge`: those URLs move.

## Build candidates without publishing

**Build Executor CLI** (`UnlikeOtherAI/nessie-computer` → `.github/workflows/executor-cli.yml`) is manually
dispatched with a stable three-part version. Its default builds Linux with a
temporary verification key. `macos=true` builds signed CLI archives for Apple
silicon on macOS 15+ and Intel on macOS 12+. Each Mac job installs its own
archive before the workflow assembles the Homebrew formula. The Intel job builds
Node from pinned source and checks both native executables' deployment targets.
`release_signing=true` selects the production Linux repository key.
The workflow has read-only repository permission and uploads artifacts only.

```sh
gh workflow run executor-cli.yml --repo UnlikeOtherAI/nessie-computer --ref main -f version=1.0.0
```

It produces DEB, RPM, a repository archive and candidate provenance. The Mac
job additionally produces a signed/notarized runtime tarball and generated
Homebrew formula. Each candidate records its exact source commit and hashes
every publishable file. Verification-key candidates cannot pass the publisher.
Changing any file after the candidate was recorded fails verification.
The Linux container explicitly trusts only its checkout path in Git's build-user
configuration. Checkout's temporary home does not carry that setting into shell
steps; without it, Go's VCS stamping and candidate provenance cannot read the
source revision. Keep this check before builds and preserve VCS stamping.

The following standalone commands run in a public executor checkout. For a
native Linux build, use Node 22, pnpm, Go 1.24+, Rust with the
`x86_64-unknown-linux-musl` target, musl-tools, GnuPG, apt-utils, rpm and
createrepo-c. Install the checksum-pinned nFPM using
`sh packaging/linux/install-nfpm.sh /path/to/tools`.
After dependency installation, lint/typecheck/build through
`pnpm exec turbo run lint typecheck build --root-turbo-json=scripts/turbo.public.json`,
then build the Rust helper with
`cargo build --release --target x86_64-unknown-linux-musl --manifest-path native/Cargo.toml`.
Set `NESSIE_EXECUTOR_NATIVE_HELPER_PATH` to that binary and
`NESSIE_EXECUTOR_VERSION` to the release version, then run
`node packaging/linux/build-packages.mjs`. No private checkout or Prisma is needed.
The legacy `build-deb.mjs` entry point still produces the existing desktop
workflow's DEB path.

The repository builder requires `NESSIE_REPOSITORY_SIGNING_FINGERPRINT` and
a GnuPG keyring holding that signing key. nFPM takes the private key through
`NESSIE_RPM_SIGNING_KEY_FILE`, outside the checkout. It signs the RPM itself;
`build-repository.mjs` verifies that signature against the imported public
key, signs APT and RPM metadata, exports only the public key, then signs
`SHA256SUMS`. Each build replaces its staging snapshot; do not append stale
packages or metadata from another version.

The local SIWC installed journey builds a separate, unsigned mock-provider RPM
with `node test/fixtures/build-installed-personal-chatgpt.mjs` in the public checkout. It uses
the same immutable Linux payload producer, with the fixture entry selected only
at build time. It runs only in a dedicated `nessie-chatgpt-fixture-*` OS account;
never publish it, sign it with production keys, or install it over another
person's executor. A native GNU helper is acceptable for this Fedora verification
candidate only and does not establish portable Linux release coverage. See
[personal inference verification](testing/executor-personal-inference.md).

## One-time release configuration

Create the public `UnlikeOtherAI/homebrew-tap` repository and its `Formula/`
and `Casks/` directories. Homebrew resolves the public tap directly.
Protect its default branch and review generated manifest updates through PRs.

Host the contents of `nessie-executor_<version>_repository.tar.gz` as static
files at `https://packages.nessie.works`, preserving the `apt/` and `rpm/`
paths. The archive includes a CNAME for that hostname, a landing page and the
public key. For GitHub Pages, use a dedicated public package repository, enable
Actions-based Pages, configure its custom domain, and deploy this archive with
`actions/upload-pages-artifact` and `actions/deploy-pages`. Set DNS to that
repository's Pages site and enforce HTTPS. Repository metadata must be deployed
together as one snapshot; retain the previous signed archive for rollback.

Restrict the `executor-cli-release` GitHub environment to the `main` branch
using a custom deployment branch policy, with no tag policy. This restriction
also protects secrets if someone changes the workflow on another branch.
Production Linux signing and the signed Mac CLI job run only from `main`;
verification builds never select the production Linux environment.
In that environment, configure:

| Name | Type | Purpose |
| --- | --- | --- |
| `EXECUTOR_REPOSITORY_SIGNING_KEY` | secret | ASCII-armored, passphrase-free release signing private key, protected by the environment |
| `EXECUTOR_REPOSITORY_SIGNING_FINGERPRINT` | variable | Full 40-character uppercase fingerprint |

Keep a recoverable offline backup of the signing key. Never commit it or copy
it into a package artifact. Only production candidates may use it; verification
runs generate and delete their own one-day key.

The owner approved a new Linux publisher before general distribution on
12 November 2026 after Maxis could no longer decrypt the old key's saved
passphrase. Its fingerprint is `18C55D26575E8B13AB9C4D98818563E10A787D82`.
Each development computer keeps an owner-only private export and persistent
environment variables naming its keyring, private export and fingerprint.
Recovery imports another machine's export; it does not depend on Windows
DPAPI. The production workflow proves signing against the embedded public key
before compiling. Follow the public
[publisher and recovery guide](../executor/packaging/linux/keys/README.md).

The Apple jobs use `.github/actions/setup-apple-signing` and a
`direct-download-release` environment in their owning repository. The public
repository needs its own main-only environment before receiving signing
material; Nessie's environment configuration is not inherited:

- Variables: `MACOS_DEVELOPER_ID_SIGNING_IDENTITY`,
  `MACOS_DEVELOPER_ID_TEAM_ID`, `APP_STORE_CONNECT_API_KEY_ID`,
  `APP_STORE_CONNECT_API_ISSUER_ID`.
- Secrets: `MACOS_DEVELOPER_ID_CERTIFICATE_P12_BASE64`,
  `MACOS_DEVELOPER_ID_CERTIFICATE_PASSWORD`,
  `APP_STORE_CONNECT_API_KEY_P8_BASE64`.
- Direct Desktop also uses the existing Tauri updater signing key and password.

The certificate must be **Developer ID Application**. Developer and Mac App
Store identities cannot substitute. The shared signer seals the packaged Node
with its own JIT entitlements, refreshes its manifest, then seals the app.
Notarization submits a ZIP of the app, staples the app, then notarizes and
staples its DMG. Both app and DMG must pass Gatekeeper. The CLI's tarball cannot
be stapled; Apple records notarization tickets for its signed executables.
The CLI embeds the signing team at build time. Before registering a login
service it verifies its installed runtime hashes, the running bundle and Node
paths, and both native binaries' Developer ID signatures against that team.
The launch agent runs Node and the bundle directly through Homebrew's stable
`opt` paths and clears Node injection variables.

Allow the protected Apple environment to build the selected trusted main
revision for manually dispatched CLI candidates as well as the existing
release tags. Do not broaden it to arbitrary branches.

Windows retains the existing UnlikeOtherAI Azure Artifact Signing account,
certificate profile and publisher pin. Minis can sign a verified candidate
using its existing Azure CLI identity; there is no exportable certificate key.
Nessie's `desktop-windows.yml` continues to build the pinned public source as
its companion release during the transition. Its existing OIDC boundary stays
in Nessie; do not copy that federated credential to the public repository.
Unattended public signing requires separately scoped repository federation.
The companion workflow signs the executor, verifies every executable and the
MSI, reads the MSI's real ProductVersion/ProductCode, generates the WinGet
manifests and runs `winget validate` for stable release tags. Edge publication
keeps its existing behavior and never submits a stable WinGet package.

Give every build that leaves the build machine its own version, test installs
included. Windows Installer does not replace an equal version: setup of a second
1.1.28 kept the old programs beside the new manifest, refused at
`SecureServiceStateRoot` and rolled back with 1603. After any 1603, remove the
`\Program Files\Nessie Executor\` pairs from `PendingFileRenameOperations`
(export the key first), or the next restart deletes the installed files.

## Publish an approved production candidate

Package publication is an explicit operator action, separate from merging
source and deploying website documentation. Build jobs create candidates;
operators provision hosting, publish verified releases and submit package-manager
updates as separate actions.

1. Build production-signed Linux and Mac CLI candidates from the same green
   `main` commit. Download both workflow artifacts into one directory,
   preserving `Formula/`.
2. Verify the public signing key fingerprint against the release configuration,
   import it into a verification keyring and run
   `gpg --verify SHA256SUMS.asc SHA256SUMS` and `sha256sum -c SHA256SUMS`.
   Test installation using APT/DNF and Homebrew, pairing, per-team startup and
   an upgrade that preserves local state.
3. Create the immutable `executor-v<version>` tag at that exact source commit.
   Push the tag, then run:
   `NESSIE_EXECUTOR_VERSION=<version> node packaging/cli/publish.mjs /path/to/candidates` in the public checkout.
   The publisher verifies each manifest's GitHub artifact attestation against
   the CLI build workflow on `main`, the exact source commit and GitHub-hosted
   runners. Only production builds attest their manifests; changing a local
   signing label or payload invalidates this proof. It also checks unchanged
   payload hashes, the matching tag, and successful main CI in the public repository.
   It sets `--latest=false`; publishing metadata never enables an automatic update channel.
4. Deploy the signed repository snapshot. Commit the generated formula to the
   tap through a PR; run `brew audit --strict`, install it and run `brew test`.
   Merge after verification.

For companion apps, Nessie's existing `v*` release workflow builds signed/notarized Mac
installers and signed Windows installers. It attaches
`package-manager-manifests.tar.gz` with `Casks/` and `winget/`.
The generators run on the native OS and reject incorrect publishers,
missing notarization, unsigned installers and moving release tags.
They also work locally from the public executor checkout. Executor artifacts
default to immutable releases in the public repository; Desktop artifacts
remain in Nessie. Transitional companion workflows explicitly set
`NESSIE_EXECUTOR_RELEASE_REPOSITORY=UnlikeOtherAI/Nessie` when the executor
artifact is still published with Nessie:

```sh
node packaging/cli/generate-app-manifests.mjs desktop v1.0.0 /path/to/Nessie-macOS-Apple-Silicon.dmg
node packaging/cli/generate-app-manifests.mjs executor executor-v1.0.0 /path/to/Nessie-Executor-macOS-Apple-Silicon.dmg
node packaging/cli/generate-app-manifests.mjs winget executor-v1.0.0 /path/to/Nessie-Executor-Windows.msi
```

For the local Windows command, set `WINDOWS_SIGNER_EKU` and
`WINDOWS_SIGNER_SUBJECT` to the same public pin used by the signing workflow.
Casks use the actual app version; WinGet uses the actual MSI version, which
can differ from the umbrella release tag.

Copy casks into the tap through a PR and verify installation on a clean Mac.
Submit the generated `manifests/u/UnlikeOtherAI/NessieExecutor/<version>/`
directory through a PR to `microsoft/winget-pkgs`; Microsoft validates and
reviews that submission. Run `winget validate --manifest <directory>` and test
installation/upgrade/uninstall before submitting. No manifest is submitted
automatically, and all pairing state survives ordinary uninstall.

## Permanent public download links

For the website, README and the 41 installation guides, each stable GitHub release
also carries these identical-byte assets, each with a matching `.sha256` file:

- `Nessie-Computer-macOS-Apple-Silicon.dmg`
- `Nessie-Computer-Windows-x64.msi`
- `Nessie-Computer-Linux-x64.deb` and `Nessie-Computer-Linux-x64.rpm`, each with its `.asc`
- `Nessie-Computer-Linux-signing-key.asc`

GitHub releases in this repository are immutable: nothing can be added after
publication. Create the release as a draft, upload every platform, check the
files, then publish it as latest. A release without the Linux files breaks every
Linux link until the next one, as 1.1.26 did. Human download links use
`https://github.com/UnlikeOtherAI/nessie-computer/releases/latest/download/<name>`.
GitHub redirects to a versioned release. Updaters and package-manager manifests
keep immutable versioned URLs and hashes. Never replace an existing release asset.
