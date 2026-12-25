# Managed runtime custody

Personal cred activation needs creation proof for every local runtime + independent live inventory. Dev Node, old packages, untracked processes never qualify via version/disk hash.

**Not a sandbox:** Protected profile refuses no terminal/coding/custom stdio; none blocks activation (11 Nov 2026; executor `SECURITY.md`). Host leases, `managed-host-check`, machine host lease were ≤1.0.40 only; later versions take none & macOS/Linux ignore runtime children. Control/inference still rechecks guard. Clearing last fence requires cred deletion + cred-process clearance (independent of usage/receipts). OS admin compromise out of scope.

| OS | Prerequisite | Refused |
| --- | --- | --- |
| Linux | Native non-elevated OS + root-owned immutable launcher | WSL, containers, unknown OS, Desktop/AppImage, old unversioned runtimes, alt CLI (local-weight stays available) |
| macOS | Root-owned immutable creator + Developer ID release + console real UID | Root, switched euid, foreign console, mutable/symlink home, legacy Homebrew launchd-Node, non-Developer-ID sigs |
| Windows | Signed session-0 service barrier + interactive companion + `windowsLaunchConsumers` | Admin-as-service/SYSTEM, dev Node, abs user pairing paths, Desktop handlers/inactive binaries, legacy CLI wrappers |

Preflight reports install/update/restart + closing elevated/old runtimes pre-OAuth (closing UI insufficient; newer disk file never adopts live process).

## Linux

- Release: root-owned readonly `/usr/lib/nessie-executor/releases/<manifest-sha256>` binding Node, executor, static helper, sandbox manifest.
- Helper verifies kernel exe, retains immutable fds, scrubs Node/loader/helper overrides, derives `HOME` from OS account, runs verified Node + fixed entry. Child blocked until durable creation metadata; parent holds gen, release, probe endpoint. Coding host & control bridge share entry; arbitrary helpers block.
- Machine lock `/var/lib/nessie-executor/custody-admission.lock` created once (checks owner, file/link, mode, marker; preserved across upgrade/uninstall). Inventory holds machine + owner kernel locks through durable publication.
- Probe enumerates same-user/elevated/product runtimes & descendants; holds kernel handles; verifies supervisors via nonce, Unix peer creds, boot ID, PID/start gen, exe digest. Unknown/inaccessible/unproven refuses. Journals/sockets = inputs only.
- Transition claim (public-only) written pre-callback frame; dead probe keeps fence while controller writable. Recovery needs new boot or proven controller/supervisor absence + original journal deleted (post-reap). Same-boot orphan w/ uncertain descendant stays blocked. Pre-pub drafts recover under same locks; abort ≠ tree-stop proof.
- Elevated exec reads public journals & protection metadata across all account homes under machine lock; protected profile/transition/cred process refuses root host exec; live elevated runtime blocks personal auth. Root never reads creds/tokens.

## Shared

- Profile access adapter: process-local bearer lease only after fresh server delegation matches profile, parent/host epochs, principal, key fingerprint. Inference adds signed private run authority + source gen/consent. Shared rotating refresh grant (single cancel won't retry); failed refresh keeps disconnect fence. Prod requires registered native runtime.
- Kernel gen (1/OS): Linux jiffies+boot UUID; macOS `libproc` µs birth+`kern.bootsessionuuid`; Windows FILETIME+boot GUID. Public `kernel-process-context <pid>` exposes gen only (no authority; `ps` invalid).
- Compiled macOS/Windows children (cred actors, coding bridges) share native creator; loader args/alt entry refused.
- Browser broker (macOS/Windows): signed native stdin-only OpenAI login (fixed auth origin/path + code flow, interactive user, public status; no OAuth state/hints on CLI args; no shell fallback).

## macOS

- Publisher: Security.framework on helper & exe; pin requires `Developer ID Application` (missing denies). Home from console-owning real UID (env ignored).
- Creator: root-owned readonly `/Library/Application Support/Nessie Executor/releases/<manifest-sha256>`. Checks sigs/hashes/live sigs. Child waits on pipe for durable journal. Admission inode + per-UID lock serialize creation/inventory. `libproc` gens + `kqueue` exits on nonce probes. Unmanaged/elevated/superseded refuse.
- Reconciliation (no subreaper/Job Objects): own current-boot `host_execution` lease keeps journal until bound process, descendants, and led group exit (unbound keeps history); ended supervisor+child drops journal. App replacement needs supervisor & runtime gen ended + group empty (still waits for live product processes). Pre-activation inventory attests ended controllers; guard archives admission/proof/journal under `retired-host-admissions/` pre-drop (failure keeps fence; live/unreadable/unmatched never retire). Current-boot journals await creator reconciliation; other/prior-boot leases never hold journals (dropped on new reg); unverifiable snapshots ignored; µs native gen claims.
- Inventory checks entrypoints vs signed manifest (legacy Homebrew blocks).
- Desktop: protected root present → all calls use `current/nessie-executor-native managed-runtime` (partial fails, no bundled-Node fallback); absent → app runtime, personal auth ineligible. `Info.plist` floor: `NessieExecutorManagedLaunchProtocol` 1, `NessieExecutorPersonalInferenceGuardVersion` 2, `NessieExecutorIndependentRuntime` 1 (open Desktop survives swap; 9 Nov).

## Windows

- `verify-service-context` (token-only): signed helper + virtual service account or `SYSTEM` session 0 (no owner/cred auth).
- Pipe: typed `prepare`/`confirm` only, pairing-owner SID required (even vs admin). Session-0 CLI reads machine key, checks scope/fingerprint/digest, returns public authority after rereading executor, origin, epoch, machine key.
- Interactive client: ephemeral `windows-service:<executor UUID>` ref + public projections only (refuses abs pairing paths; no user-key fallback). Fixtures inject API + state reader (no env flag/op).
- Companion stdin bridge: service endpoint only; verifies pipe handle, session-0 service/SYSTEM token, exe, publisher, server gen.
- Launch: signed `managed-runtime --` parent (pins admin release w/o write/delete share, publisher + format-1 `managedRuntimeGuardVersion: 2`, suspended Node in kill-on-close Job Object, binds helper/child/account/session/job pre-resume, retains until kernel clearance).
- `managedCustody` (public-only): `%ProgramData%\\Nessie Executor\\custody\\machine.json` (survives unpair/death/EOF/uninstall). Fence published pre-ACK; `release\n` ends hold only. Job Object/ConPTY leases need full job observation to release; raw consumers hold machine lease + readonly `managed-host-check` (MCP cannot borrow transient lease). Unknown/old/other-owner/elevated block; v2 virtual-service daemons ok w/ pinned record/job/consumers. `SYSTEM` = attestation only.
- `machineEpoch` (separate from nonce): probes share fence w/ separate observer holds (`managed-protection-status`); dead hold recovers w/o clearing epoch.
- Revoke/clear: revoke records owner/epoch. Clear (signed interactive owner): pins user root, checks null guard + absent creds/keys/drafts (un-read), service proves owner jobs + unknown cred runtimes gone (token-free v2 daemons ok; actors/controllers/unknown helpers/extra members refuse). Tray hands cleanup to standalone helper post-EOF/job exit + startup retry; launcher reconciles abandoned preflight. Null guard/EOF/usage/receipts never clear fence. Ref: [job membership verification](../testing/windows-custody-job-membership.md).
- Shared host admissions hold machine lease pre-exec; release needs job clearance before local lease (unknown stop keeps both). Read-only ops use separate signed check; old/missing protocol refuses.
- Installed inventory: owner HKCU + machine/user registries; exact service account + fixed `ImagePath`; pins signed service/tray (even w/o autorun) w/ admin v2 releases matching manifest digests; changed/unreadable/malformed/env-expanded refuse; reread pre-ACK; pins held.
- Blockers: Desktop handlers/inactive binaries, legacy CLI wrappers (user/machine/process PATH, npm). PATH allows derived Windows dir, token home, protected ProgramFiles, owner shell-folders only. Independently versioned/user-writable Desktop fails even w/ sig+hashes.
- MSI: finalizes `windowsLaunchConsumers` post-Authenticode (protocol-v2 binds final SHA-256s in manifest); floor hashes launchers vs manifest.
- Console pairing: service code flow alongside Add team. UAC helper verified as elevated tray; enrollment admits session login owner (not admin SID). Unelevated tray starts pairing → `paired-by-sid` = pipe caller. Clients verify signed service pre-forward; refusal keeps service backend.
