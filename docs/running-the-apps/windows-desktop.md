# Windows Desktop

> Chapter of [Running the Native Apps](overview.md).

## Pairing and unpairing

- **Signer gate:** release tray verifies publisher via compiled `NESSIE_DESKTOP_WINDOWS_SIGNER_EKU` before pairing or starting user connections at login (missing pin refuses both).
- **Standalone tray vs service vs CLI:**
  - **Nessie Computer** tray pairs teams under signed-in Windows account (**Paired teams → Add team**; **Folders**/**Commands** scope to selected team; [executor-local-controls.md](../executor-local-controls.md)).
  - Boot-time `NessieExecutor` service keeps authenticated control pipe (virtual account cannot run personal coding sessions; adding user connections preserves service keys).
  - Headless CLI: `nessie-executor login`, `teams`, and executor ID for start/stop/replace. Never copy service keys into Desktop or vice versa; tray refuses silent duplicate Desktop/CLI pairing.
- **Pairing flow:** (1) install intended app; (2) open local executor controls, choose **Nessie** server (prod in dev builds) & workspace folder, get code; (3) claim code in Nessie ([pair a computer](../executor-pairing.md#pair-a-computer)); (4) verify Online, review Sharing/Agents. Use real `claude.exe` (not npm/PowerShell shim; Windows supplies ConPTY).
- **Lifecycle:** service starts at boot. Tray **Settings** has launch-at-login + **Restart a connection if it stops** (default on; quitting tray stops tray-owned connections).
- **Nessie Desktop connections:** a connection made with **Connect this computer** runs only while Desktop does. Desktop remembers which ones were left running (`desktop-left-running` beside the pairing state) and starts them when it opens on Windows and Linux, retrying while Nessie cannot be reached (`runtime/resume.rs`, `runtime/start.rs`). A computer Nessie refuses is forgotten and reads as stopped. **Stop computer** and **Forget pairing** forget it too, also while a reconnect is under way, so it stays stopped. On a Mac the menu bar app does this itself.
- **Unpairing:** **Disconnect**/**Delete** in Nessie first, then stop daemon (`Stop-Service NessieExecutor` + uninstall for service; stop + local forget for Desktop). Uninstall alone does not revoke server pairing.
- **LAN dev install (unsigned, no auto-update):** startup entries `Nessie` and `Nessie Computer (development)` in `HKCU\Software\Microsoft\Windows\CurrentVersion\Run`; script `%LOCALAPPDATA%\Nessie\executor-start.ps1`; state `%LOCALAPPDATA%\com.unlikeotherai.nessie.desktop\executors\<executor-id>`; log `%LOCALAPPDATA%\Nessie\executor-daemon.log`.

### Desktop application icon

- Canonical source: `assets/icon-1024.png`. Regenerate platform exports after change: `pnpm --dir desktop run icons:generate`.
- `window_icons.rs` sets both native icon slots from multi-res ICO (32 px small, 256 px large) and retains handles for app lifetime (Tauri default picks 16 px small / empty large). Verify via Rust tests + `WM_GETICON` post-install.

### Build (embedded verification only)

```sh
pnpm install --frozen-lockfile
pnpm --dir desktop run tauri:build:embedded -- --bundles nsis
# With executor controls enabled (pin Artifact Signing profile EKU):
NESSIE_DESKTOP_WINDOWS_SIGNER_EKU=<PROFILE_SPECIFIC_EKU> \
  pnpm --dir desktop run tauri:build:embedded -- --bundles nsis,msi
```

- **Do not daily-drive embedded builds:** serves frozen `index.html` from `tauri.localhost`, bypassing `admin/src/lib/build-freshness.ts` and CI-only direct updater. Use CI release (`desktop_webview_url()` loads `https://app.nessie.works`).
- **Vendored package:** `packages/billing-statement-protocol/` must keep upstream LF bytes (no `core.autocrlf`, no local edits/regen; update upstream pin).
- **Node LICENSE fallback:** build fetches & validates official licence matching local Node version if installer omits `LICENSE`. Config: `desktop/src-tauri/tauri.conf.json` (NSIS + WiX).
- **Signing client:** trusted CI installs .NET 8 + `Microsoft.ArtifactSigning.Client` `1.0.146` via `scripts/prepare-windows-signing.ps1` (verifies SHA-256 + Microsoft Authenticode, sets `NESSIE_ARTIFACT_SIGNING_CLIENT_ROOT`, explicit deadlines). Ref: [Microsoft Artifact Signing](https://learn.microsoft.com/en-us/azure/artifact-signing/how-to-signing-integrations).
- **Runtime trust:** `NESSIE_DESKTOP_WINDOWS_SIGNER_EKU` (`1.3.6.1.4.1.311.97.*`, stable across daily leaf renewals; macOS analogue `NESSIE_DESKTOP_SIGNING_TEAM_ID`). Checked via `WinVerifyTrust` + EKU match (other profiles refused).
  - Workflow compiles exact Node/executor-bundle/native-helper hashes into binary pre-sign (adjacent manifest not self-authoritative). Missing EKU → `unsigned_release`; no Hyper-V (Windows Home) → `workspace_only`. Second launch forwards `nessie://`, restores & focuses window.
- **State DACLs & repair:** `%LOCALAPPDATA%\Nessie\executors\<id>` uses explicit non-inherited owner-only DACL (signed-in user + SYSTEM) verified by `nessie-executor-native.exe`. Daemon stop closes parent-liveness pipe (10 s wait; sandbox daemon never force-killed).
  - Writes run `secure-owner-only-file` before publication (stamps account SID without changing DACL so elevated CLI state stays readable by ordinary tray). Repair older elevated files: run `secure-owner-only-file <absolute-file-path>` elevated as that account, restart tray (refuses other accounts, broad DACLs, dirs, symlinks).
  - Proven file/path absence returns `EXECUTOR_STATE_SECURITY_NOT_FOUND` (mapped to `ENOENT`; other I/O & access failures remain errors).

### Releases, and how they are signed

- **Release workflow (`.github/workflows/desktop-windows.yml`, `windows-latest`):** builds NSIS, desktop MSI, executor MSI; runs Rust tests (shell, native helper, provenance, service, tray); signs pre-hash (Node exes keep upstream Authenticode).
  - Runs install/launch/uninstall smoke tests + real executor control-loop test (local peer: enrollment, claim, descriptor, heartbeat, poll, receipts, read, refused traversal, COW write, draft review; packaged `nessie-executor.cjs`, no loader args). Triggers: `workflow_dispatch`, `windows-edge.yml` (`desktop-edge`/`executor-edge`, [releasing.md](../releasing.md#edge-builds-from-main)), `v*` via `release.yml`.
- **PR check (`Windows Native`, `.github/workflows/desktop-ci.yml`):** triggers on `desktop/`, `executor/`, `assets/` only. `windows-scope` fans out 4 `windows-latest` legs (`windows-desktop-tests`, `windows-executor-tests`, `windows-desktop-installer`, `windows-executor-msi`) w/ `sccache`, Turbo cache, Kelpie CEF SDK (`libcef_dll_wrapper`), Prisma gen, unsigned runtime.
  - Executor MSI leg uses hash-verified non-bootable guest-kernel fixture (release builds real pinned kernel). No signing secrets/uploads. Run via Bella on Windows pre-PR ready. (Required GitHub check: app ID `15368`, strict protection off.)
- **Trust boundaries & OIDC:** `desktop/src-tauri/tauri.windows.conf.json` holds `digestAlgorithm: "sha256"` + `null` placeholders overridden by CI. `v*` tags and `main` builds fail closed when signing settings are absent; manual source overrides / other branches build unsigned.
  - Environments: `direct-download-release` (`v*`/`main`, release-owner approval) and `windows-signing` (`main` only, no reviewer). Immutable OIDC subject: `repo:UnlikeOtherAI@253458965/Nessie@1202770373:environment:<name>`. Self-hosted Hyper-V runner job gated to exact trusted `main` run or release tag after signed build/install pass.

| Repository variable | Value |
| --- | --- |
| `AZURE_CLIENT_ID` | `nessie-github-signing` managed identity client ID |
| `AZURE_TENANT_ID` / `AZURE_SUBSCRIPTION_ID` | Artifact Signing tenant and subscription |
| `WINDOWS_ARTIFACT_SIGNING_ENDPOINT` | Regional account endpoint |
| `WINDOWS_ARTIFACT_SIGNING_ACCOUNT` / `WINDOWS_ARTIFACT_SIGNING_PROFILE` | Account and certificate profile names |
| `WINDOWS_SIGNER_EKU` | Durable profile-specific EKU compiled into release |
| `WINDOWS_SIGNER_SUBJECT` | Expected certificate subject for verification |

- `scripts/sign-windows-artifact.ps1` invokes Artifact Signing (excludes interactive browser credential; fails if unattended auth misses deadline). Workflow checks every `.exe`/`.msi` with `Get-AuthenticodeSignature` for `Valid` + expected subject + EKU. Absent vars → unsigned dev build warning (service & desktop refuse executor controls).
- **Manual verification** (compare subject, not daily-renewing thumbprint; hash in `SHA256SUMS` or `.sha256`):

```powershell
Get-AuthenticodeSignature .\Nessie_<version>_x64-setup.exe | Format-List Status, StatusMessage, SignerCertificate
Get-FileHash .\Nessie_<version>_x64-setup.exe -Algorithm SHA256
```

### Installing, replacing, and collecting logs

- **Install / replace:** `Nessie_<version>_x64-setup.exe` (per-user NSIS → `%LOCALAPPDATA%\Nessie`, no admin); `Nessie_<version>_x64_en-US.msi` (deployment tooling). Running newer installer preserves `nessie://` registration & local executor pairings. Admin UI updates on reload from `https://app.nessie.works`.
- **Logs:** desktop writes no disk log (use `Ctrl+Shift+I` console). Service logs to `%ProgramData%\Nessie Executor\logs\service.log` (never contains challenges, keys, or child output):

```powershell
Get-Content "$env:ProgramData\Nessie Executor\logs\service.log" -Tail 100
Get-WinEvent -FilterHashtable @{ LogName = 'System'; ProviderName = 'Service Control Manager' } |
  Where-Object { $_.Message -like '*NessieExecutor*' } | Select-Object -First 20
```

### The standalone Nessie Computer package

- Builds `NessieExecutor_<version>_x64.msi` (+ `.sha256`). Requires Windows, Node 22, MSVC, WiX **pinned at `5.0.2`** (WiX 7 OSMF EULA requires explicit owner decision):

```powershell
dotnet tool install --global wix --version 5.0.2
node executor\packaging\windows\build-msi.mjs
```

- **Build env:** `NESSIE_EXECUTOR_VERSION` (`major.minor.build`, overrides `executor/package.json`); `NESSIE_WINDOWS_SIGN_COMMAND` (`%1`, signs binaries before staging since native helper bytes are pinned in runtime manifest). Icons generated via `node executor/scripts/generate-icons.mjs` from `assets/logo/nessie-executor-mark.svg`.
- **Install (`msiexec /i .\NessieExecutor_<version>_x64.msi`, 1 admin prompt):**
  - Installs `C:\Program Files\Nessie Executor\`: `nessie-executor-runtime.exe`, `nessie-executor.cjs`, `manifest.json`, `NODE_LICENSE`, `nessie-executor-native.exe`, `nessie-executor-service.exe`, `nessie-executor-tray.exe`.
  - Installs `resources\`: `nessie-hyperv-bridge.exe`, 4 pinned PowerShell VM scripts, `guest\` kernel + initrd builder, `manifest.json` (SHA-256 verified before use; FAT32 boot disk created at runtime).
  - Registers auto-start service `NessieExecutor` as `NT SERVICE\NessieExecutor` (no password/interactive logon).
  - Adds account to Hyper-V Administrators SID `S-1-5-32-578` (skipped cleanly on editions without Hyper-V → `workspace_only`).
  - Registers Hyper-V socket GUID `0000c000-facb-11e6-bd58-64006a7986d3` (`0x0000c000` = vsock port 49152) under `HKLM\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Virtualization\GuestCommunicationServices` (`ElementName` = `Nessie Executor`).
  - Creates `%ProgramData%\Nessie Executor\executors\`, applies owner-only non-inherited DACL (service + SYSTEM) to state, `executors`, `pending` (re-verified every service start).
  - Adds user `Run` entry for tray.
- **Uninstall (`msiexec /x`):** removes service, registry entries, `Run` entry; **retains `%ProgramData%\Nessie Executor`** (delete manually to forget pairings).
- **Tray pairing (**Nessie Computer → Pair with Nessie**):** picks workspace folder, single elevated prompt merges `NT SERVICE\NessieExecutor` **Read** onto folder + enrolls caller SID over ACL-gated pipe (future tray calls never elevate). Displays 8-digit code (10-min TTL); claim in **Admin › Computers › Add a computer**.
  - Persists unfinished attempt across restarts; **Cancel** retires server attempt before deleting pending key. Existing pairing offers **Replace pairing** or **Keep pairing** (refuses while local drafts/sandboxes remain; stops old daemon + proves key to revoke old binding). Single team in tray flow; org/team names fetched live (never stored).
  - `nessie-executor pair` without explicit state dir on Windows redirects to tray. Reboot retries with backoff; **Stop** cancels retries for current service run, **Start** resumes.
- **Tray states & menu:** grey (stopped), green (running), amber (tearing down guests), red (unreachable/refused). Right-click: status, per-executor **Start**/**Stop**, **Pair with Nessie**, **Open Nessie**, **Open logs folder**, **Quit** (stops tray only; service/daemons stay up). Left-click opens status window.
- **Control pipe (`\\.\pipe\NessieExecutor`, JSON lines):** local Admins + recorded SIDs (no remote clients; refreshes list per connect). Commands: `pairingStart`, `pairingStatus`, `pairingCancel`, legacy `pairingConfirm` (= status), `status`, `start`, `stop`, `describe`, config.
  - Serializes actions, keeps pending keys private, requires initiating account to finish, refuses pending attempt in different folder. Blocked replace returns `workspace_cleanup_required`. Unknown failures return fixed msg (no child output).
- **Local boundary:** full path & pairing secret stay local (Nessie sees basename). **Change folder** refuses with drafts/sandboxes; submits signed descriptor revision (local if stopped).
  - **Forget pairing on this computer** stops daemon, deletes key, folder & COW drafts after confirm (server record/audit stay). Native refusals render verbatim. Tampered install keeps service up, starts no daemon, returns reason (tray red, desktop `unsigned_release`).
