# Managed runtime custody

Personal credential activation requires creation proof for every supported local
runtime, plus independent live inventory. The Linux package supplies one fixed
native launch path; development Node, old packages and untracked processes do not
become trusted by reporting a version or hashing their current working files.

The package installs a root-owned readonly release under
`/usr/lib/nessie-executor/releases/<manifest-sha256>`. The manifest binds Node, the
bundled executor, the static native helper and sandbox resource manifest. The
native helper checks its actual kernel executable, opens and retains the immutable
release files, scrubs Node/dynamic-loader/helper overrides, derives HOME from the
OS account, and executes the verified Node descriptor with the fixed bundled entry.
The child cannot execute before durable creation metadata is published. The native
parent retains its process generation, release and probe endpoint for the whole
child lifetime. Coding host and compiled control bridge children use this same
entrypoint; existing arbitrary agent/terminal helpers remain activation blockers.

Every managed launch joins the fixed root-owned machine lock and its owner-account
kernel lock. An activation inventory holds both locks through the controller's
durable protection publication. The native probe independently enumerates actual
same-user processes, elevated Node/product runtimes and descendants. It retains
kernel process handles and authenticates each creation supervisor through a fresh
nonce, Unix peer credentials, boot ID, PID/start generation and loaded executable
digest. Unknown processes, inaccessible observations, unsupported generations or
unproven descendants refuse activation. Journals and sockets are evidence inputs,
never the inventory itself.

Before publishing the callback frame, the probe writes a public-only transition
claim naming the controller's retained creation record. If the probe dies, new
launches remain fenced while that controller can still write. Recovery requires a
different kernel boot or positive controller/supervisor generation absence together
with removal of its original creation journal. Normal journal removal occurs only
after the supervisor has reaped its complete adopted tree. A same-boot orphan with
an uncertain descendant remains blocked. Incomplete pre-publication drafts recover
under the same kernel locks; transport abort is never tree-stop proof.

The root installer creates `/var/lib/nessie-executor/custody-admission.lock` once.
It validates ownership, ordinary-file/link shape, mode and protocol marker; it
never replaces the inode on upgrade or uninstall. Elevated managed execution uses
public root-owned process journals and reads only public protection metadata. It
checks all authoritative account homes while holding the machine lock. Any
protected profile, unresolved transition or credential-bearing process refuses
root host execution. Conversely, any live elevated product runtime blocks personal
activation for its entire lifetime. The root controller never reads provider
credentials or supplies tokens to another process.

This is creation/lifetime custody, not a sandbox. A protected profile refuses no
terminal, coding or custom stdio execution, and none of them blocks activation
(Ondrej, 11 November 2026; the executor's `SECURITY.md`). The host
leases, `managed-host-check` and machine host lease described below are what
versions through 1.0.40 took; later versions take none, and the macOS and Linux
inventories no longer count a program a runtime started. Trusted
control/inference code still rechecks its guard.
Clearing the last fence requires credential deletion and positive credential-process
clearance, independently of provider usage or pending receipt settlement.

Linux personal auth requires a native non-elevated OS context. WSL, containers and
unknown contexts refuse it; disconnected local-weight execution keeps its existing
availability. Installation/update/restart and closing an elevated or old runtime
must be stated in the local preflight. This boundary does not defend deliberate OS
administrator compromise. Windows requires its actual signed service-wide launch
barrier and interactive-user companion; macOS requires its managed immutable native
creation path. Neither platform inherits Linux eligibility from these primitives.


Installed-entrypoint checks are distinct from live probes. The personal CLI currently
requires the exact root-owned package launcher for its immutable release and refuses
known Desktop/AppImage desktop registrations, old unversioned package runtimes and
alternate installed CLI entrypoints. A newer file beside a previously loaded process
never adopts that process. An updated Desktop launch consumer must join this same
native gate before that installed context can be eligible; merely closing its UI
is insufficient. This conservative limitation is surfaced before OAuth, while
ordinary disconnected Desktop/local-weight execution keeps its existing behavior.

The profile access adapter returns a process-local bearer lease only after a fresh
server-derived delegation matches the retained profile, parent and host epochs,
principal and key fingerprint. Inference additionally requires the signed private
run authority and exact source generation/consent. Local concurrent calls share
one rotating refresh grant; cancelling one call does not retry that grant. A
disconnect fence cannot be overwritten by a failed refresh. This adapter is not
an activation bypass: its production stores require the registered native
credential runtime, and no unsupported platform factory is enabled by it.

Kernel generation reads now have one native implementation per OS. Linux uses
start jiffies and its boot UUID; macOS uses libproc's microsecond birth and
`kern.bootsessionuuid`; Windows uses creation FILETIME and the kernel boot GUID.
The public `kernel-process-context <pid>` command exposes only that generation.
It grants no credential custody, managed creation or inference authority. These
facts still require the independent launch/barrier consumers before native
personal-login eligibility; rounded `ps` wall time is not native birth evidence.

macOS publisher verification uses Security.framework directly for the running
helper and installed executable. Its compiled team pin requires the Developer
ID Application extension, excluding Apple Development, App Store and ad-hoc
signatures. Missing publisher configuration denies trust. Unsigned native tests
exercise rejection and kernel facts; a successful signed installation cannot
be verified until the Developer ID certificate is available. This primitive
does not supply managed creation/inventory by itself.

macOS personal context derives the home directory from the real OS UID and
requires that UID to own the actual console login. Root, switched effective UID,
foreign console users, mutable or symlinked homes refuse. Environment variables
do not select a credential root. This context still grants no inference authority
without signed release, creation, inventory and owner delegation evidence.

Windows' token-only `verify-service-context` command requires the signed helper
and the exact installed virtual service account or SYSTEM in session zero.
An elevated administrator does not substitute for that machine context. This
machine-only prerequisite authenticates no browser or pairing owner and grants
no credential access; the typed owner-bound service pipe and persistent machine
launch barrier remain required.

The Windows service pipe now accepts only typed personal attestation prepare and
confirm operations. It requires the recorded pairing-owner SID even when an
administrator reaches the general control pipe. The signed session-zero CLI
alone reads the machine key, sends the fixed server challenge/delegation purposes
and validates the returned scope/fingerprint/digest. The pipe returns only public
challenge or delegation authority; it never exports a machine key, provider
token, OAuth callback or arbitrary signed blob. The interactive client uses only
an ephemeral `windows-service:<executor UUID>` reference and fresh public
pairing/scope, challenge/confirm and disconnect projections. It never reads or
copies the machine-key store, and a service refusal never falls back to a user
machine key. Source, epoch, fingerprint, digest and confirmation nonce checks
surround fresh pairing rereads. This producer alone does not enable Windows OAuth.

The companion's signed native stdin bridge always addresses that service
endpoint; it cannot borrow the user-session CLI machine key after a refusal.
Before forwarding proof it authenticates the actual pipe server's retained
process handle, session-zero service/SYSTEM token, executable identity and
pinned publisher, then rechecks the connected server generation. A lookalike
user-owned pipe cannot receive the request. It returns public authority only;
credential activation still requires the remaining machine custody barrier.

Both service attestation responses reread the exact paired executor, origin,
connection epoch and machine key before returning public authority. A concurrent
unpair or replacement cannot publish an authority from the superseded pairing.

The macOS native creator uses a root-owned readonly release under
`/Library/Application Support/Nessie Executor/releases/<manifest-sha256>`.
It verifies Developer ID publisher trust, fixed executable hashes and actual live
process signatures. The child waits behind a kernel pipe until its generation
journal is durable. The machine admission inode and per-UID launch lock serialize
creation with inventory. libproc provides independent process generations;
kqueue retains exit observations during nonce-bound native probes. Unmanaged,
elevated or superseded product processes refuse admission. Ended owner-account
controllers follow the retained-history reconciliation below.

macOS does not have Linux's subreaper or Windows Job Objects, so it accepts
recorded evidence instead of a tree-closure proof. A runtime's own host lease (a
`host_execution` registration its child made in this boot) keeps its creation
journal until the process the lease bound, the descendants recorded with it and
a group it leads are all gone. An unbound lease retains its original history.
A journal whose supervisor and child ended is dropped on that same evidence,
whether it was a one-shot command's or a crashed daemon's.

An app replacement needs the native supervisor and runtime generation to have
ended and the runtime group to be empty; it still waits for every live product
process. It does not need proof that arbitrary escaped owner programs stopped.
Before personal activation, the nonce-bound signed native inventory attests ended
host-controller generations from the guard under the retained launch barriers.
The guard archives each original admission, this proof and its original creation
journal when present under
`retired-host-admissions/` before removing its active authority. Failed archive
publication preserves the active fence. A live controller or group, unreadable
metadata or unmatched generation never authorizes retirement. This also handles
an admission whose older creator already removed its journal. Current-boot
journals stay until normal creator reconciliation can remove them. The
owner-account boundary admits unrelated programs the owner runs and does not
claim sandbox isolation or termination of escaped programs.

Another runtime's leases, and leases
from an earlier boot, never keep a journal; counting every lease had left 371
journals on one Mac in half an hour and blocked both its team and its runtime
swap. A supervisor no longer ends on a process snapshot it cannot verify. The guard drops
host and runtime registrations from earlier boots when a new one is made. The
creator observes descendants while live and retains release handles
until closure. This custody path is not a claim of credential-inaccessible sandbox
isolation. Packaging, launch consumers and signed installed verification still
gate activation; the unsigned native path never grants personal credentials.

The Windows production service/tray launch their fixed CLI through the signed
native `managed-runtime --` parent. It pins the administrator-owned ordinary
release files without write/delete sharing, verifies the pinned helper publisher
and format-1 `managedRuntimeGuardVersion: 2`, creates Node suspended in a named
kill-on-close Job Object, and asks the authenticated service to independently
bind the actual pipe helper, child generations, account/session and job before
resuming. The parent retains the release and complete job until kernel process
clearance. Development direct Node launches remain activation blockers.

`managedCustody` is a closed public-only service protocol. Its service/SYSTEM
store is `%ProgramData%\\Nessie Executor\\custody\\machine.json`, outside every
pairing directory; unpair, process death, transport EOF and installer removal
cannot erase its owner-bound fences. Inventory publishes the durable fence before
the nonce-framed native ACK. `release\n` ends the inventory hold, not protection.
Release-build Job Object/ConPTY launches acquire service-wide host leases; their
release requires an independent full managed-job membership observation. Every
raw launch consumer also uses the shared held machine lease and read-only
`managed-host-check`; existing MCP sessions cannot borrow a transient lease as
clearance. Unknown, old, other-owner and elevated runtimes block activation.
Native-derived fixed v2 virtual-service daemon/control work is eligible only
with the same pinned creation record, complete job evidence and machine host
consumers. SYSTEM is admitted only for fixed machine attestation; it does not
substitute for the virtual service's ordinary runtime or the credential owner.

Windows inventory reports a stable `machineEpoch` separately from its fresh
nonce. Repeated preflight/credential probes reuse one owner fence and retain
separate observer holds. `managed-protection-status` exposes only that owner's
epoch/revocation projection. A completed observer releases its hold; process
absence can recover a dead hold without erasing the protection epoch.

Revoke records the exact owner/epoch durably. Clear is a separate signed native
interactive-owner operation: it pins the actual user root, verifies null public
guard protection and absence of credentials, companion keys and abandoned secret
drafts without reading them, then asks the service to prove every owner managed
job and unknown credential-capable runtime gone. Proven token-free v2 daemons
can remain, but credential actors, public controllers, unknown native helpers
and extra arbitrary job members refuse clearance. The tray hands cleanup to a
standalone signed helper after EOF and the native parent's complete job exit,
and retries recovery at startup. The fixed native launcher also reconciles an
abandoned preflight before publishing another child. Recovery proves both owner
file deletion and process/job clearance atomically at the service; null local
guard metadata or controller EOF alone never removes a fence. Provider usage
and receipt settlement do not constitute this proof. Shared platform consumers
and a signed installed candidate still require
integration verification before Windows personal authentication is eligible;
unsigned tests or the existing older installed service supply no such evidence.

The focused Windows unknown-child custody test observes exact kernel job
membership after process exit/handle release before asserting clearance; its
bounded synchronization, scoped fixture cleanup and native selection are in
[job membership verification](../testing/windows-custody-job-membership.md).

Compiled macOS and Windows executor children use the same native creator as their
desktop/service entrypoint, including credential actors and coding bridges. Loader
arguments or a different bundled entry refuse creation. macOS admission and
writer claims use the native microsecond process generation; rounded `ps` birth
times cannot identify a credential owner or clear its retained claims.

macOS and Windows open the OpenAI login URL through their signed native OS browser
broker. A bounded stdin-only operation admits the fixed authorization origin/path
and code flow, requires the actual interactive user and returns only public status.
OAuth state and account hints never become process command-line arguments. Missing
publisher or native context refuses browser launch without a shell fallback.

macOS inventory also checks known installed app entrypoints against the exact
signed current runtime manifest. A legacy Homebrew installation, whose launchd
consumer starts Node directly, remains an explicit compatibility blocker until
replaced; merely stopping its current process is insufficient.

The macOS Desktop producer includes the same native helper and inside-out
manifest update as the standalone menu bar/CLI producers. Once Nessie Computer's
protected root exists, every Desktop executor invocation runs through the
installed factory, `current/nessie-executor-native managed-runtime`, exactly as
the Nessie Computer menu app does; the native creator proves immutable bytes,
publisher and custody before Node. A partial install fails at that factory and
never falls back to the Node bundled in the app. Without a protected root,
ordinary local operations use the app's own runtime, and personal authentication
remains ineligible. The app's `Info.plist` declares the sealed consumer floor
(`NessieExecutorManagedLaunchProtocol` 1, `NessieExecutorPersonalInferenceGuardVersion`
2, `NessieExecutorIndependentRuntime` 1), so a signed Developer ID build may stay
open while Nessie Computer swaps in a new runtime. Before 9 November the Desktop
pinned its own manifest's release and otherwise started its bundled Node, so the
swap that repairs a stale install waited for Nessie to quit.

Shared Windows host admissions retain a native service machine lease before the
local guard grants terminal, coding or custom stdio execution. Release first
requires native job clearance, then removes the local lease; an unknown native
stop preserves both fences. Existing/read-only operations use a separate signed
machine host check, so a service-owned daemon cannot infer permission from its
different local profile directory. Older or unavailable service protocols refuse.
Windows production personal controls also refuse a legacy absolute user pairing
path before reading its machine state. Only the ephemeral service reference can
prepare, delegate or disconnect personal authority. Portable signature fixtures
explicitly inject both their in-memory API and state reader; neither is selected
by a runtime environment flag or public operation.

The signed interactive inventory checks installed launchers independently of
live process inventory. It reads the actual owner's HKCU and both machine/user
registry views, requires the exact virtual-service account and fixed service
ImagePath, and pins signed service/tray files with administrator-protected v2
releases whose manifest digests equal the selected release. The tray shipped
beside that runtime is checked even without an autorun entry. Changed,
unreadable, malformed or environment-expanded launch registrations refuse.
Registrations are reread before the inventory ACK and their executable/release
file pins remain held through the inventory lifetime.

Registered Desktop handlers, known inactive per-user/machine Desktop binaries,
and legacy CLI wrappers in persistent user/machine PATH, the process PATH or
known npm locations conservatively block Windows personal activation. PATH
expansion accepts only independently derived Windows directory, actual token
home, protected ProgramFiles registration and owner shell-folder registrations;
unknown variables, ambiguous relative search entries and unreadable locations
refuse. Current independently versioned or user-writable Desktop releases do
not qualify solely from publisher signature or matching disk hashes. This floor
does not widen compatibility or update an installed service; a compatible signed
installed candidate and exercised consumer evidence remain release prerequisites.

The standalone Windows MSI finalizes `windowsLaunchConsumers` only after the
service/tray's Authenticode signing and staging. Its closed protocol-version-2
projection binds both final SHA-256 values into the protected runtime manifest.
The native installed floor hashes each retained signed launcher file against
that selected manifest; publisher identity alone cannot make an older launcher
compatible. Missing, malformed or changed consumer evidence refuses personal
activation. Other ordinary launch packages may omit this standalone-service
projection, but that omission never establishes Windows personal eligibility.

The Windows console's optional personal-plan pairing uses the authenticated
service code flow while preserving ordinary interactive Add team connections.
The UAC helper is independently observed as the signed elevated tray. Control
enrollment admits the actual active login owner of that retained process's
session, rather than treating an approving administrator's SID as the owner.
The unelevated tray subsequently starts the service pairing, which records the
actual impersonated pipe caller as `paired-by-sid`. Neither WebView nor helper
request supplies an owner claim. Every service control client authenticates the
actual signed service process before forwarding a request. A refusal retains the
selected service backend; no user pairing, key copy or identity migration occurs.
