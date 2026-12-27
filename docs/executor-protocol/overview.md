# Executor Protocol and Threat Model

**Status:** Phase 1 pairing control plane in progress
**Authority:** Authoritative implementation contract replacing remote-MCP-worker design. No executor schema, endpoint, companion, or UI may contradict this spec.

## Table of Contents

- [Threat model and verification](threat-model-and-verification.md)

- [Protocol and threat model](#1-scope-and-non-goals)
- [Sandbox, forced egress, and credentials](sandbox-forced-egress-and-credentials.md)
- [Conversation leases](conversation-leases.md) — how a person's own follow-ups keep local apps
- [Host coding sessions: the `coding-sessions` bridge](host-coding-sessions.md)
- [Live terminal sessions](terminal-sessions.md) — tmux/ConPTY, read-only viewers, sharing, setup and verification
- [Live coding sessions](live-sessions.md) — the daemon doorbell socket, session change push, owner alerts and answers
- [Computer monitoring](computer-monitoring.md) — on-demand readings and a locally cached minute of history
- [Host coding sessions: containment and teardown, per supervisor](host-coding-sessions-containment.md)
- [Command attachments](command-attachments.md) — the images a result references, uploaded before its receipt
- [Command cancellation](command-cancellation.md) — signed Stop/Pause delivery and process teardown
- [Managed runtime custody](managed-runtime-custody.md) — native process admission and installed release proof
- [Personal inference sign-in](personal-inference-auth.md) — local OAuth, profile authority and credential custody
- [Folder sync](folder-sync.md) — the signed `sync` lane that mirrors a private computer owner's Documents

## Invariants

- Outbound HTTPS/WSS (TLS 1.3) only; Nessie never dials a machine or trusts a self-signed server cert.
- All signed payloads: RFC 8785 JCS bytes prefixed with ASCII domain separator (e.g. `nessie.executor.descriptor.v1\n`), Ed25519 key in OS owner-only storage; server stores public key, fingerprint, enrollment verifier, short-lived cert metadata only.
- Selected team is the data boundary; `private`/`project`/`organization` scope is immutable per executor.
- `ToolCall` + `queue_jobs` are the sole invocation lifecycle; `ExecutorCommand` is 1:1 metadata with no separate poller/lease/retry/terminal state.
- `team.promote` is the sole host-write boundary for guest/COW work; no model-facing schema.
- Raw file contents, terminal output, browser DOM, credentials, and factor material never enter DB rows, audit, logs, realtime events, or error reports.

## 1. Scope and non-goals

Paired capability-bearing endpoint running a constrained team sandbox or managed coding session on a user-controlled machine (neither an MCP server instance nor Docker/GCloud). First executable release: **macOS 15+ Apple Silicon only**, per-session Linux micro-VM via `Virtualization.framework`; unsupported hosts advertise no executable capability. Non-goals: SSH, ambient remote shell, attaching existing tmux servers, cloud-side stdio, arbitrary local-network proxy.

## 2. Trust boundaries

| Principal | Can do | Cannot do |
| --- | --- | --- |
| Human user | Pair/manage when entitled; confirm access or invocation changes | Expand locally denied policy or act without current entitlement |
| Agent (incl. PA) | Invoke available op; prepare proposed access change for requester | Administer access, self-approve, pick free-form executor, alter local policy, apply prepared change |
| Nessie control plane | Resolve availability, bind run, lease commands, store redacted audit, send policy narrowing | Dial machine, widen local policy, read host creds, treat terminal text as auth/outcome |
| Executor daemon | Enforce local policy, pair outward, run VM/gateway, ack commands | Expand scope, accept stale/replayed work, expose host team/creds directly, send raw data to audit |
| Guest VM / guest coding CLI | Work in COW sandbox via gateway | Reach host files/creds, direct network/DNS, or promote host change |
| Host-local coding bridge (`coding-sessions`) | Act with host OS user's full authority (files, git/SSH creds, coding-agent login); accept follow-ups; write host files directly. Private executor, pairing owner only | Be driven by anyone except pairing owner (`EXECUTOR_CODING_SESSIONS_OWNER_ONLY`), learn caller from model, run unreviewed config |

Guest `coding.*` stays isolated from host files/creds/prompt channel and writes host only by promotion; `coding-sessions` is the sole exception, gated at both command creation and daemon poll collection ([host-coding-sessions.md](host-coding-sessions.md)). Signed descriptors prove the paired key made the claim, not that the host is uncompromised (UI must disclose this).

## 3. Scope, availability, and authority

| Scope | Invocation rule | Human access management |
| --- | --- | --- |
| `private` | Requesting user AND exact invoked agent are named assignees | Assigned human `admin` only (agents: `use` only) |
| `project` | User entitled to exact project AND immutable run project matches | Project administrators |
| `organization` | User has organization entitlement | Organization owner/admin |

- `ExecutorPrivateAssignment`: `private` only (`user`: `use`/`admin`; `agent`: `use` only). ≥1 active human private admin while usable; direct removal of final admin fails. Offboarding leaving none stops new work, drains, revokes.
- Org owner/admin break-glass: revocation-only (`revoke`/`remove`) inside selected team; no private roster, sessions, or content; never silently transfers private access.
- Prepare, confirm, and lifecycle mutation share action-specific authority. Bound roles come from fresh canonical UOA admission + locked current custody (never local membership mirror or caller role claim). Local installs use active local membership and reject UOA-bound substitution.
- Pause, resume, drain: ordinary management authority. Disconnect, remove: ordinary confirmation (no extra factor). Details: [management.md](management.md).
- `ExecutorAgentOperationGrant(executorId, agentId, operationKey)` required alongside stable logical tool grant; new descriptor operations start denied.
- Single resolver (API, worker, UI, realtime, PA): `available = discoverable ∩ exactOpGrant ∩ logicalToolGrant ∩ scopeMatchesRun ∩ onlineAndDescriptorApproved ∩ localPolicyPermits`.
- Connectors reuse `@nessie/mcp-manage` authority + requesting-user credential state. Resolver returns safe reason codes + opaque candidate handles (never executor ID, other users' roster, or credential state); consuming a handle creates the binding transactionally.

## 4. Pairing and machine identity

### 4.1 Cryptography
- Ed25519 key pair in OS-protected owner-only storage; RFC 8785 JCS + ASCII domain separator; TLS 1.3; public PKI chain only (no self-signed endpoints). Client certificates required before command dispatch.

### 4.2 Machine-first pairing
8-digit, 10-min, single-use code binds machine key and activates executor immediately (no machine-side confirmation). Next signed poll saves connection, starts daemon, names team, exposes one-click Remove. Contract: [code-pairing.md](code-pairing.md).

### 4.3 Phase 1 daemon presence
| Mechanism | Contract |
| --- | --- |
| Claim | Rate-limited, 1-min, HMAC-authenticated opaque token (`<b64url>.<b64url>`); signed under `nessie.executor.daemon.claim.v1`. Server stores SHA-256 digest, consumes atomically, advances durable connection epoch under executor advisory lock, fences prior daemons. Never reopens `draining`/`paused`/`error` as `online`. |
| Heartbeat | Signs `{executorId, epoch, timestamp}` under `nessie.executor.daemon.heartbeat.v1`; ±1 min window; stale epoch rejected. **60 s** sole liveness threshold (durably marks offline before list/select/dispatch). Availability-only except `codingSessionClose` (stop-only; [host-coding-sessions.md](host-coding-sessions.md)). |
| HTTP control client | 15 s deadline; cancelled on shutdown; single in-flight heartbeat suppresses next interval. |
| Owner pause / team names | Heartbeat `ownerPaused` ([owner-pause.md](owner-pause.md)); connectionless team-name read ([team-names.md](team-names.md)). |
| Descriptor update | While owning current epoch, higher revision verified via `nessie.executor.descriptor.v1` against paired raw Ed25519 key. Reused revision w/ diff policy or rollback fails closed. Newer stored as `pending_review` until human approves. |

### 4.4 Rotation and recovery
Key rotation: two-proof canonical request (old key + new key) with fresh epoch; invalidates prior client certs only after both proofs and required human confirmation. Lost key cannot reclaim: revoke and re-enroll. Cert renewal requires live current-key proof and cannot bypass revocation.

## 5. Outbound control connection and descriptors

- Candidates store SHA-256 digest, executor, reviewed capability revision, requester, agent, scope context, auth revision, expiry, consumption receipt. Never emit executor ID; binding consumes exactly 1 unexpired digest and revalidates all gates.
- CLI defaults service/state to owner-only dir; operator may select HTTPS service + state dir. Sole non-TLS exception: desktop-packaged debug build injects `http://127.0.0.1:${NESSIE_API_PORT}` (default `:5454`); no user flag allows non-TLS prod or arbitrary loopback.
- Initial COW subset: `file.list`, `file.read`, `file.write`, `team.review`, `sandbox.stop`. `command.run`: shell-free argv in no-egress guest via reviewed bundle. Browser disabled until configured; coding refused.
- `nessie-executor configure --operations ...`: narrows/restores COW subset. Adding `team.promote` requires `--native-helper` (absolute, owner-only, non-link, owner-executable binary; rechecked before every apply). Increments revision locally; daemon claims/connects/signs → **Overview → Local policy proposals** review with fresh human verification. No agent/PA activation or bypass endpoint; PA may inspect signature-free summary and emit confirmation card.
- Local file boundary: **one canonical workspace root** (never nearest common parent). UI shows basename only; full path stays in owner-only state. Replaced only via native folder picker after all local drafts/sandboxes are removed; sent over stdin, increments revision for human review.
- `nessie-executor configure-browser`: adds exact `browser.open`, `browser.observe`, `browser.act` + `sandbox.stop` (rejects without `sandbox.stop`). Requires owner-private initrd-builder, kernel, signed VM-helper, runtime-bundle, and ≥1 exact HTTPS origin; re-verifies artifacts/digests; never uploads paths or origins. Reconnect + human review required.
  - `browser.open` starts 1 lease-bound VM; `browser.observe` returns bounded a11y tree + optional downscaled WebP from that run only; `browser.act` allows closed navigate/click/type/press/scroll by observed a11y node ID (no pixels/selectors/script).
  - Teardown on `sandbox.stop`, VM exit, daemon shutdown, fenced poll, or 10-min local session limit. Access/descriptor/lifecycle changes advance epoch; next 1 s poll fails closed and stops all live guests.
  - `maxSessions` enforced across all run IDs; durable browser-session row consumes 1 open attempt before VM start (no restart retry loop). Activity tab Recent work shows status only (no content/controls; links entitled origin channel; revoke review; notes origin ceiling is not uploaded). Fresh private browser profile leaf per VM; rejects COW-preseeded profile.
- **Connected Chrome tabs (`connected_browser`, foundation inert/not advertised):** `browser.connected.open`, `.observe`, `.act` distinct from guest browser (may carry user login). Refused until server proves interactive private originating run + owner-only disclosure provenance. Future contract: human selects visible tab, approves exact HTTPS origin ceiling + 10-min lease; replay-fenced typed obs + closed actions (no CDP proxy, JS, selectors, DOM/HTML, cookies, storage, clipboard, downloads, uploads, raw extension frames, profile paths; password/passkey/MFA/payment/permission/file-upload controls excluded); owner-scoped before model ingestion; immediate detach on tab loss, disconnect, origin change, fence, Stop, revocation, or expiry.
- On connect, daemon sends `executor.hello.v1` `{type, executorId, connectionId, connectionEpoch, descriptor: {revision, policyDigest}, signature}`. Server takes connection advisory lock, keeps 1 active epoch, rejects stale/rollback. Idle daemons heartbeat signed digest; interactive sessions hold outbound control stream.
- Descriptor contains structural facts only (schemas, resource/network limits, platform facts, local-policy digest); monotonic revision per key; new ops start `pending_review` and ungranted; cannot nominate host path or grant cloud authority.

## 6. Binding, queue lifecycle, and command receipts

- **Binding:** `ExecutorBinding` created under PG txn advisory lock on `(runOrSessionId, operationKey)`, then executor lock rechecks initiating human, agent, scope/project membership, approved descriptor, exact op grant, logical grant, online status, auth revision → consumes candidate, advances monotonic binding fence, stores executor/revision/fence/candidate digest. Retry reuses binding. Dispatch repeats all checks under executor lock and advances queue lease; never re-selects executor.
- **Initiating human:** message author, OR standing policy (confirmed w/ fresh verify by pairing owner of every named executor, for that trigger's ticket work started by a person's move; trigger/host config unchanged; system kickoffs only; bound afresh; `coding-sessions` only; [ticket-work-machine-access.md](../standards/ticket-work-machine-access.md)).
- **Exclusive 4-op bundles (fresh run, 1 durable session, legacy single-bind & mixed/later binds refused, withheld unless all 4 reference same session, post-lock re-read on poll):**
  - Browser (`ExecutorSession`): `browser.open`, `browser.observe`, `browser.act`, `sandbox.stop`. `open`: `pending`→`active`; `stop`:→`stopped`; terminal unavailable `open`/`observe`/`act`:→`failed`; fences persist `stopped` in epoch-advance txn.
  - Managed Codex (`coding_session`): `coding.launch`, `coding.observe`, `team.review`, `sandbox.stop`. Only `launch` consumes `pending`; `observe`/`review` require `active`/`attention`; failed launch→`failed`; exited observe→`attention`; `stop` tears down exact session only.
- **Receipts & polling:** Transitions: `leased → accepted → started → result-acknowledged`. Frame binds `commandId`, `ToolCall`/run provenance, binding fence, capability revision, expiry, idempotency key, canonical arg digest, payload digest; rejects mismatch, stale policy, replay, changed digest; structured results only.
  - `POST /api/executor-daemon/commands/poll` (distinct `poll` sig domain): hands out **1 command at a time**. Concurrent poll (`concurrency: 1`, `capacity`, `activeCommands`, `waiting`, `stoppedSessions`) refused `400 VALIDATION_ERROR` naming those fields (sig unchecked against old fields) → daemon polls serially for that epoch. Released only while queue job is processing. Sig/liveness/epoch/binding-fence checks run in same executor-locked txn as selection. Duplicate poll recovers same idempotency-keyed envelope.
  - Receipt sig (`receipt` domain) + epoch check run in same txn as receipt transition; server recomputes terminal result digest. Queue payload stores command ID only. Raw args/results AES-256-GCM encrypted at rest under deployment secret; DB keeps bounded ciphertext + canonical digests.
  - At wait deadline, worker takes receipt lock once → returns committed terminal result or marks `unknown_outcome` (matching later receipt resolves).
  - **Local recovery journal (owner-only):** write before `accepted`; advance before execution; persist bounded structured result before terminal receipt; restart replays pending recovery before polling. Died mid-exec → `EXECUTOR_COMMAND_UNKNOWN_OUTCOME` (no rerun). Result refused as `EXECUTOR_COMMAND_RESULT_INVALID` → journal `EXECUTOR_RESULT_REFUSED` with own digest and replay that. Result images upload first under `attachment` domain ([command-attachments.md](command-attachments.md)).
- **Folder sync lane:** Separate from command poll. `private` executor, owner-allowed in Nessie → `/api/executor-daemon/sync/*` signed under `nessie.executor.daemon.sync.v1` w/ signed `operation` (headers on 2 byte routes). Re-prepares owner authority live; toggle is not a descriptor revision ([folder-sync.md](folder-sync.md), [../standards/folder-sync.md](../standards/folder-sync.md)).
- **Cancellation:** Stop/Pause persist exact command cancellation; daemon checks signed `cancel` on poll endpoint while busy, kills process tree, journals cancelled result. Older daemons keep original response/TTL. Stop/Pause do not wait for ack ([command-cancellation.md](command-cancellation.md)).
- **COW file backend:** `file.list`, `file.read`, `file.write`, `team.review`, `sandbox.stop` (+ non-model-facing server-authored `team.promote`). Relative paths only; rejects traversal, symlinks, hardlinks, special files, non-ordinary root; returns no host path. `file.write` creates bounded daemon-owned COW snapshot using server run ID (paired root never opened for write). `team.review` emits ≤100 changed relative paths (kind, byte count) + canonical manifest digest binding base & draft SHA-256s; fails closed if over receipt cap. Not a micro-VM/network isolation boundary. `sandbox.stop` removes only derived run dir.
- **Launch routes & recovery:** `POST /api/v1/executors/threads/:threadId/executor-runs` atomically creates human msg, pending run, task, bindings, `run.execute` job (accepts `agentId`, opaque candidate, content, exact small bundle; never executor ID; rolls back bundle on any failure). Legacy `POST /api/v1/executors/runs/:runId/executor-bind`: single non-browser op. Lease carry ([conversation-leases.md](conversation-leases.md)) uses same fenced binder; `executor.command` queue job holds lease during execution. Lost ack → `unknown_outcome` + `needs_setup` (exact later terminal receipt resolves).

## 7. Approval and access-change continuations

`ExecutorApproval` (invocation) and `ExecutorAccessChange` (access diff) share one continuation: canonical subject digest, actor user, executor/policy/descriptor revisions, expiry, fencing token, one-time consumption, audit receipt.

1. `*_prepare` records exact user/agent/op diff, returns opaque single-use token.
2. Web/companion renders structural confirmation control bound to token (chat text is never confirmation).
3. Private assignment, elevation, and revocation require fresh server-side password re-proof (passwordless accounts fail closed pending SSO/WebAuthn; opaque binding kept on continuation). Other actions require structural confirmation. Factor material never enters prompts, transcripts, DB, or logs.
4. Confirmation rechecks entitlement, revision, and digest before commit.

PA prepare is valid only in requester's PA DM (never shared channel, scheduled job, child run, arbitrary agent run). PA has no confirm tool; audit separates acting user and PA delegation provenance. For `team.review`, worker decrypts receipt internally and emits short-lived web control without exposing draft content, host path, or encryption secret.

## 8. Sandbox, forced egress, and credentials

Per-session Linux micro-VM; team root RO via virtiofs; no host shell/home/Docker socket/SSH agent/extra mount/inherited env/direct network. Full multi-OS details (incl. Firecracker/Hyper-V): [sandbox-forced-egress-and-credentials.md](sandbox-forced-egress-and-credentials.md).

| Layer | Contract |
| --- | --- |
| `executor/vm` (Swift) | Probes/validates macOS 15+ Apple Silicon boot config: owner-owned, non-link, single-link kernel/initrd/disk, bounded CPU/RAM, RO disk, entropy only; no NIC/share/graphics/host bridge. Test: `swift test --package-path executor/vm`. |
| `GuestControlSession` | Fixed guest-initiated vsock control port (1 conn/VM, no replace, non-TCP); returns fd ownership to `VZVirtioSocketConnection` on close. |
| Control codec v1 | 4B BE length, ≤64 KiB JSON frame, ≤32 KiB payload. Empty-payload `hello` carries fresh 32B base64url boot token once (constant-time verify); no guest-initiated requests; 1 outstanding host request; 10 s handshake, 30 s default / 5 min max request deadline. |
| Egress tunnel | Derived 43B base64url `HMAC-SHA-256(bootstrapToken, "nessie-executor-egress-v1")`. Prelude: 48B (`NEXG` + `0x01` + 43B token), constant-time check, ≤16 active/admitting tunnels; descriptor closed on release; no HTTP/DNS/TCP in listener. |
| `executor/guest` | Static Linux arm64 `/init` (no shell/pkgmgr/mount/net client). `build-guest-initrd.sh`: token on stdin only, writes uncompressed initrd into new file in `0700` parent (remove after VM stop). Guest validates/deletes token, connects host CID 2, sends `hello`, wipes buffer. Unknown/malformed → `EXECUTOR_GUEST_CAPABILITY_UNAVAILABLE`. |
| Privilege drop | Root only mounts `/proc`, requested COW virtiofs, removes token. Drops groups/GID/UID to COW non-root owner (or `65534:65534` if no team). Root-owned share fails boot; no setuid/reacquisition. |
| COW & egress boot | Single `nessie-cow` virtiofs at `/work` (`nodev,nosuid,noexec`; host dir from `ensureSandboxTeam` only). `nessie.egress=1` requires control socket; guest proxy on `127.0.0.1:8137`, ≤16 streams, host-CID vsock port `49153`. Host bridge Unix socket ≤96 path bytes, owner-only dir. |
| Helper `session` & pipes | Takes lease COW dir, CONNECT-gateway socket (short owner-only temp dir), boot token on stdin; opens egress listener only after verified `hello`. Post-ready stdin/stdout pipes carry framed requests (`runtime.inspect` booleans only; 1 outstanding). |
| Guest browser | Exact HTTPS origin policy (no creds/port); manifest browser under `/runtime` (no shell/`PATH`), COW-local `HOME`/`TMPDIR`, owner-private profile under `/work`. `browser.observe`: pinned `127.0.0.1:9222/json/list`, ≤32 targets, ≤200 a11y nodes, ≤8 KiB WebP. `browser.act`: 5 typed CDP actions on fresh node (no script/coords/WS exposure). 1 launch/run ID. |
| Runtime bundle | `nessie-guest-runtime.json`: versioned manifest of regular files, SHA-256, exec flag, browser/tmux/Codex/Claude entrypoints (rejects symlinks/hardlinks/shared perms/extras/missing/changed digest/neither browser nor tmux). Copied to lease-owned non-writable `runtime` snapshot, mounted on `nessie-runtime` at `/runtime` (RO, `nosuid,nodev`, exec). Guest re-hashes manifest + every file against VM-only `sha256:` digest before drop/`hello`. |
| `guest-lease.json` | Beside COW draft: `{runId, bindingFence, serverCommandId, localLeaseId}` (no paths/tokens/args). Blocks 2nd lease or `sandbox.stop`; release requires all 4 exact values. |
| Handshake probe | `runGuestVmHandshake` (companion-only, not model/`ExecutorSession`) re-reads lease, passes token on stdin, cleans up + releases lease in `finally`. Helper `handshake` checks 43B token→hello; `EXECUTOR_VM_GUEST_HANDSHAKE_FAILED` keeps browser/coding unavailable. |
| Desktop companion | Bundled CJS + exact Node + license + hash-manifest. Earlier invitation IPC (legacy clients): start/stop, COW policy only; native folder picker; `--pair-input-stdin`; OS confirm dialogs; no path/key/secret in IPC response. Release IPC: `https://app.nessie.works` + pinned Developer ID only; dev build local-only. Parent-liveness pipe stops all guests before dropping singleton lease. |
| Managed Codex | `nessie-executor configure-codex`: auth-file path only (initrd builder reads → guest `/run/nessie-executor` → deletes initrd leaf pre-drop). Fresh 4-op bundle; `coding.launch` consumes `coding_session`, runs pinned Codex in tmux `=nessie:0.0`, instruction after `--`. Only egress `https://chatgpt.com`; no host `~/.codex`/`~/.claude`/keychain/API env. Pre-launch canary proof: direct + nested child sandboxes get `EACCES`/`EPERM` on control/auth canaries, tmux socket, egress listener. `coding.observe`: dead-pane `{agent, lifecycle, exitStatus?}` only (no capture/prompt channel). Optional `--team-cow` is lease-only. Helper entitlements: `com.apple.security.virtualization`, `com.apple.security.hypervisor` (`executor/vm/scripts/build-signed-vm-helper.sh` is ad-hoc only; release needs provisioning profile). |
| Egress gateway | Sole virtual NIC → owner-only Unix-socket HTTPS CONNECT listener (no TCP/NAT/DNS/QUIC). Uses `@nessie/runtime` `safeFetch`/`pinnedFetch` + `pinnedConnect` (single validate+dial, no second SSRF policy). Browser: owner-local origin allowlist; Codex: fixed origin. |

## 9. Promotion is the sole host-write boundary

- `team.promote` requires exact op grant, logical grant, local policy, binding, approval, fence, and full receipt chain. No model-facing schema.
- `executor/native`: descriptor-only (`fd 3` paired root, `fd 4` COW draft; no path args/JSON).
  - `team-preflight`: no-follow open, rejects links/special files/mount crossings/bad names, recomputes base + draft + canonical manifest digests.
  - `team-apply` (daemon-internal only, not descriptor/worker tool): re-runs preflight; copies drafts into `.nessie-executor-promotions` journal under paired root w/ manifest, approval digest, binding fence; no-replace moves base→journal then staged→parent. Rolls back uncommitted journal before new work; cleans up committed. Private to daemon user; malformed fails closed. No mkdir (parent must exist).
- `.nessie-executor-promotions` is reserved: denied after normalizing dot segments + `/` and `\`, excluded from snapshots/listings/manifests.
- Doorway: **Your reviewed drafts** (Activity tab → Waiting for your approval; requester-originated runs only) → prepare single-use continuation → confirm with a fresh password, or an emailed sign-in code for an account without one. Server rechecks review result digest, manifest digest, run/user/agent, auth revision, op/logical grants, active policy, executor identity → binds `team.promote`, derives approval digest over review + fence, creates command/queue/`ToolCall`, consumes continuation. Daemon rebuilds local manifest and refuses mismatch before native helper.

## 10. State and error contract

```text
pending_pairing → online ↔ offline
        │             ↓
        └──────────→ draining → revoked
                         ↓
                       error
```

- `paused`: online with command acceptance disabled (**Turned off**). Owner pause is `ownerPausedAt` beside `online` (availability reason: `owner_paused`). `draining`: no new bindings, cancels active. `revoked`: invalidates client certs + candidates. `error`: sanitized reason only.
- Error/reason codes (never disclose private executor, other users, paths, creds, raw output):
  `EXECUTOR_NOT_DISCOVERABLE`, `EXECUTOR_OFFLINE`, `EXECUTOR_SCOPE_MISMATCH`, `EXECUTOR_OPERATION_UNGRANTED`, `EXECUTOR_DESCRIPTOR_UNREVIEWED`, `EXECUTOR_POLICY_CHANGED`, `EXECUTOR_BINDING_FENCED`, `EXECUTOR_COMMAND_REPLAY`, `EXECUTOR_COMMAND_UNKNOWN_OUTCOME`, `EXECUTOR_APPROVAL_STALE`, `EXECUTOR_CANDIDATE_INVALID`, `EXECUTOR_PROMOTION_CONFLICT`, `EXECUTOR_PROMOTION_UNSAFE_PATH`, `EXECUTOR_EGRESS_DENIED`, `EXECUTOR_CREDENTIAL_REVOKED`, `EXECUTOR_RESULT_REFUSED`, `EXECUTOR_VM_GUEST_HANDSHAKE_FAILED`.

## 11. Threat model and mandatory verification

See [threat-model-and-verification.md](threat-model-and-verification.md).
