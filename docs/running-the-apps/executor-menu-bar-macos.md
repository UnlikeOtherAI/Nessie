# Nessie Computer for macOS

Chapter of [Running the Native Apps](overview.md). Client of `nessie-executor` (never a second writer of `<state-dir>/executor-state.json`; CLI counterpart: [linux-desktop.md](linux-desktop.md)).

## Pairing and unpairing

1. Install **Nessie Computer.app** in `/Applications`, open (releases require Developer ID signing + notarization).
2. Panel → **Pair this Mac** → **Nessie** → **Choose folder…** → **Get pairing code** (8 digits, Copy, countdown, name, fingerprint).
3. Claim in **Admin › Computers › Add a computer** ([pair a computer](../executor-pairing.md#pair-a-computer)); verify fingerprint + team.
4. Enable **Start at login**; confirm Online. Quitting app stops daemon (closing panel doesn't).
5. Set local program & real nonsymlinked coding roots, assign agents, share. `claude`/`tmux` must be in daemon env (incl. at login).

Unpair: **Disconnect**/**Delete** in Nessie first (removing app doesn't revoke identity), disable **Start at login**, quit. Other team: **Replace pairing…** (retires old connection first), reassign agents/sharing. Unload custom LaunchAgents separately (`Start at login` manages `SMAppService` only); LAN dev plist `~/Library/LaunchAgents/com.unlikeotherai.nessie.executor.user-install.plist`: `launchctl bootout gui/$(id -u) <plist-path>` + delete plist. Never copy machine keys between hosts.

## Application and distribution

Status-bar UI for settings, folder reach, and allowed CLIs against `<state-dir>/executor-state.json`.

## Installing it

- `Nessie-Executor-macOS-Apple-Silicon.dmg` (GitHub release; Apple Silicon only; bundled pinned Node). Plain volume: app + `/Applications` symlink.
- `Developer ID Application` signed, notarized, stapled to DMG & app (no Gatekeeper bypass/`xattr -d`). Reject filenames with `UNSIGNED-DEVELOPMENT` or `DO-NOT-INSTALL`.
- Verify:
  ```sh
  shasum --check --ignore-missing SHA256SUMS
  codesign -dvv Nessie-Executor-macOS-Apple-Silicon.dmg 2>&1 | grep -E 'Authority|TeamIdentifier'
  xcrun stapler validate Nessie-Executor-macOS-Apple-Silicon.dmg
  spctl --assess --type open --context context:primary-signature -vv Nessie-Executor-macOS-Apple-Silicon.dmg
  ```

## You may already have it

- Nessie Desktop Developer ID builds embed app at `Contents/Library/LoginItems/Nessie Executor.app` (**Admin › Computers › Open Nessie Computer**).
- Standalone: DMG or `brew install --cask unlikeotherai/tap/nessie-executor-app`.
- Single instance (`Sources/Core/SingleInstance.swift`): shared bundle ID, state dir, daemon lease (2nd launch activates 1st & exits). Desktop prefers `/Applications` or `~/Applications` copy after verifying signature + pinned team. Menu bar app owns daemon (Desktop **Start/Stop daemon** step aside; Desktop-started daemon stays Desktop's).

## First run and pairing

- **Add team** → folder → **Get pairing code**. Polls `pairing-status` every 3s; claim saves connection, starts daemon, selects team in **Paired teams** (**Connected to** org/team). **Remove** disconnects; **Cancel pairing** cancels via runtime (closing window leaves attempt until expiry).
- Multi-team: **Folders**/**Commands** scope to selected team; **Settings** holds login/restart toggles. Names in memory only. Same console as Windows ([local executor controls](../executor-local-controls.md)).
- API origin defaults to prod (releases HTTPS; dev allows local). Validator: `executor/packages/protocol/src/executor-pairing-origins.ts` (+ Swift tests).
- JSON commands: `pairing-start`, `pairing-status`, `pairing-cancel` (folder + replacement on stdin).
- Bundled runtime: `/Applications/Nessie Executor.app/Contents/Resources/executor-runtime/` (CLI, pinned Node `nessie-executor-runtime`, license, `manifest.json` SHA-256s verified pre-serve; built by `executor/scripts/prepare-runtime.mjs`).
- Supervision: `nessie-executor serve --parent-liveness-stdin`. Launch starts paired executor post-lease check (**Open Nessie Computer when I log in** auto-starts). Manual stop persists for session; unexpected exit restarts w/ backoff while **Restart a connection if it stops** is on (default). Unfinished replacement keeps prior stopped across restarts until recovered/cancelled.

## Where state lives

- Owner-only root: `~/Library/Application Support/Nessie Executor/executor` (bundle-ID independent, shared standalone/nested). Extra connections: `Nessie Executor/connections/<connection-id>`.
- Pre-create discovery scans Desktop, legacy menu bar, and CLI roots (1 level; no key open/symlinks/deep scans; adopts 1 legacy pairing in place, multiple need review). Dev state-dir override scans only that dir + sibling `connections`.

## Uninstalling

1. Quit from status bar (graceful 10s stop, never `SIGKILL`); `SMAppService` drops automatically.
2. Remove in **Admin › Computers**.
3. Trash `/Applications/Nessie Executor.app`.
4. To forget pairing, delete `~/Library/Application Support/Nessie Executor/executor/`.

## What this DMG does not carry

No `executor/vm` micro-VM helper or guest kernel; sandboxed commands/browsers/coding sessions use existing machine paths configured at pairing time. File review/drafts need only workspace bundle.

## Building the installer

Requires SwiftLint (`brew install swiftlint`, strict) + Node 24 + Cargo (custody helper; team pin from `NESSIE_DESKTOP_SIGNING_TEAM_ID`; inside-out signing rewrites helper/Node hashes pre-seal). Producer: `executor/packaging/macos/build-dmg.mjs` → `executor/menubar-macos/scripts/build-app.sh`. Plan: `executor/packaging/macos/dmg-plan.mjs` (`node --test executor/packaging/macos/dmg-plan.test.mjs`). Icons: `assets/logo/nessie-executor-mark.svg` → `node executor/scripts/generate-icons.mjs` → `executor/menubar-macos/Sources/App/Assets.xcassets` (also Windows icons; `build-app.sh` rejects iconless bundle).

Personal ChatGPT custody selects exact root-owned immutable release via native creator; DMG installs it via app-bundled helper using Developer ID Application identity (no Installer cert; [Mac helper contract](../../executor/docs/macos-update-helper.md)). Legacy `node executor/packaging/macos/build-custody-package.mjs <prepared-runtime> <output> <version>` unused (needs finalized `Contents/Resources/executor-runtime`, `NESSIE_EXECUTOR_INSTALLER_SIGNING_IDENTITY`, notarization, Gatekeeper check).

### The release build

```sh
pnpm prisma:generate
pnpm exec turbo run build --filter=@nessie/executor...
NESSIE_EXECUTOR_SIGNING_IDENTITY='Developer ID Application: <LEGAL_NAME> (<TEAM_ID>)' \
NESSIE_DESKTOP_SIGNING_TEAM_ID=<TEAM_ID> \
APP_STORE_CONNECT_API_KEY_ID=<KEY_ID> \
APP_STORE_CONNECT_API_ISSUER_ID=<ISSUER_ID> \
APP_STORE_CONNECT_API_KEY_PATH=/absolute/path/AuthKey_<KEY_ID>.p8 \
  node executor/packaging/macos/build-dmg.mjs --require-signed
```

| Env var | Purpose |
| --- | --- |
| `NESSIE_EXECUTOR_SIGNING_IDENTITY` | Full `Developer ID Application` identity (`security find-identity -v -p codesigning`); `-` refused |
| `NESSIE_DESKTOP_SIGNING_TEAM_ID` | Expected Apple team ID verified post-sign |
| `APP_STORE_CONNECT_API_KEY_ID`, `APP_STORE_CONNECT_API_ISSUER_ID` | Notary API key IDs |
| `APP_STORE_CONNECT_API_KEY_PATH` | `.p8` path (CI decodes `APP_STORE_CONNECT_API_KEY_P8_BASE64`) |
| `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD` | Alt notary auth (+ `NESSIE_DESKTOP_SIGNING_TEAM_ID`) |
| `NESSIE_EXECUTOR_VERSION` | Optional; must match `CFBundleShortVersionString` |

Pre-build refusals: partial notary creds; missing creds w/ `--require-signed`; `NESSIE_EXECUTOR_SIGNING_IDENTITY=-`; non-`Accepted` notarization (never stapled); failing `spctl`; `CFBundleIdentifier` outside `com.unlikeotherai.nessie.`.

### The development build, on a Mac with no certificate

```sh
NESSIE_EXECUTOR_DMG_UNSIGNED_DEVELOPMENT=1 node executor/packaging/macos/build-dmg.mjs
```

Emits `NessieExecutor_<version>_<arch>-UNSIGNED-DEVELOPMENT-DO-NOT-INSTALL.dmg` (same volume label + refusal banner); macOS refuses launch; native checks refuse personal auth; release workflow rejects it.

### In CI

`.github/workflows/release.yml` → **macOS Executor menu bar** (tags): Apple Silicon DMG w/ shared keychain & inside-out signer; independently runs `codesign --verify --deep --strict`, `Authority=Developer ID Application:` + `TeamIdentifier`, `stapler validate`, `spctl` on DMG & mounted app. Casks generate only from verified installers. `.github/workflows/ci.yml` → **Test** runs `dmg-plan.test.mjs` on PRs (no macOS/DB).
