# T03C continuation: protected candidate remains unqualified

Latest public source-only byte commit:
`adc1a19ca0d3cacae51b9c4d36b3e7f29ef6b3c3`, pushed on
`t3/t03c-custody-continuation`. Exact source files are
`src/coding-session/agent-byte-frames.ts`, `agent-byte-transport.ts`,
`agent-process.ts` and `agent-process-input.ts`; fixtures are
`test/agent-byte-transport.test.ts`. Documentation adds
`docs/protected-provider-bytes.md` and updates `docs/original-session-authority.md`.
The only new shared registration hunk adds the fixture to public
`package.json`'s existing `test:executor-private-assignments` task.

Node builtin syntax probes (`--max-old-space-size=128
--experimental-transform-types --check`) passed for those five TypeScript
files; builtin package JSON parsing and both repositories' `git diff --check`
also passed. No dependency install, typecheck/compiler, test suite, Cargo,
database, server/browser/native launch, signing or service change ran. Static
syntax success does not establish type compatibility or runtime correctness.

After the coordinator grants a serial window and this checkout's own dependency
preparation, the next concrete qualification command remains:

```powershell
$env:NODE_OPTIONS = '--max-old-space-size=512'
$env:TURBO_CONCURRENCY = '1'
pnpm exec turbo run test:executor-private-assignments --config=scripts/turbo.public.json --concurrency=1
```

Run from the assigned checkout's `executor/` only, with at least 12 GiB free at
actual Maxis start and one heavy job. Build prerequisites remain; the compiler
child must stay at or below 5120 MiB. This is a request for a bounded future
tranche, not a granted lane or reservation. Signed native qualification also
needs the missing authority/serializer producers and compatible candidate.

The later byte continuation and exact missing native-association authority are
recorded in [the prerequisite audit](2026-11-08-t03c-native-association-prerequisite.md)
and [the byte contract](../../executor/docs/protected-provider-bytes.md). Generic
SDK stdin remains closed. These source changes do not qualify protected launch.

The preserved T03C implementation is recovered into an exclusive new checkout.
Two further launch/lifetime corrections are authored. No compiler, test suite,
provider, database, signing command or installation ran in this continuation.
The parent has been asked for a bounded native qualification window.

## Source and preservation

- Assigned checkout: `C:/Users/ondre/.t3/worktrees/Nessie/t3-2b296112` on Maxis.
- Private and public branches: `t3/t03c-custody-continuation`.
- Private base: `426cafa72642f6addd72712779e3da639bb26084`.
- Preserved private head: `ab86cafabb41be9284aa171bf65d132e19bd1535`,
  with code at `d8967174b7ac2f8608790728331f7fb54bd35157`.
- Preserved public head: `244ebb46dee2c4ea441173c2fb9a0eae25570d11`.
- Private source merge: `025b7e250c9459d5477d95a88c6a0e30950205fb`.
- Public source merge: `c336ce17bbda9a6361815646abf5a991cd900b17`.
  It combines the preserved transport with the qualified
  `7bfc7da24ecc5908004c367e6f21121ad3c83bd8` historical-capture base.
  Both merges were conflict-free. No files in `packaging/session-engine` or
  `packages/t3-session-source` changed in the public merge.
- Public continuation code and regression fixtures:
  `d5f6ab311ef477245e7126f7db97603074f37847`.
- The private gitlink remains `7bfc7da24ecc5908004c367e6f21121ad3c83bd8`.
  The parent owns pin advancement and final integration.

The old recovery owner reported completed before this continuation. The old
checkout was not edited. Its uncommitted
`20261108004000_original_private_session_custody/migration.sql` was read only
for its digest, which still equals
`9a091bbed4f0e8b7a128f84415d9a419be56c758b0735fe9c6663b5a63a0976d`.
It was not copied into migrations, frozen, executed or replaced. The recovery
manifest, old dependency outputs and old database targets remain untouched.

The historical [transport report](2026-11-08-t03c-effect-transport-qualification.md)
retains its original results: public 7, private 35, API 8 and worker 4 passes;
effects 18 passes and 4 failures; native receiver 4 passes. Those results are
not reruns against this continuation.

## Corrections and self-review

`executor/src/coding-session/terminal-driver.ts` now uses the existing
`executorChildCommand` for `terminal-session-process`. The previous raw packaged
Node child was contained by the outer Job but was not registered by the managed
creator. Its inner ConPTY helper therefore could not satisfy `HostAcquire`'s
direct-parent generation and exact release check. The fixed helper retains the
normal CLI entry, inherited pipes, original effect carrier and configured
terminal program. No arbitrary loader or fixture entry joins managed custody.
The existing child-command fixture now explicitly covers this terminal command
on Windows and macOS. Actual terminal launch remains unrun.

`executor/native/src/job_run.rs` explicitly terminates its existing Job after
the program exits and before service host-lease release. The authorized relay
owns a duplicate Job handle; dropping the main handle alone cannot trigger
kill-on-close while that duplicate remains. The root's exit status is retained
when termination succeeds. Failure stays a refusal, and the service still owes
positive whole-job clearance. The new kernel regression keeps a duplicate
handle alive while checking that explicit termination ends a suspended synthetic
child. It is authored, not executed, and supplies no release or human authority.

Static review checked that the terminal's inner launch still consumes the signed
original operation and that service `Register` and `HostAcquire` retain their
actual process/token, parent-generation, release and machine-fence checks. No
service admission, personal-provider, original-human, capture or source-filter
contract is relaxed. The changes leave the qualified historical projection and
all exact original T3 identities untouched.

## Observed installed prerequisites

Read-only inspection on Maxis found the running `NessieExecutor` service under
`NT SERVICE\NessieExecutor`, installed at `C:/Program Files/Nessie Executor`.
Its manifest names version `1.0.13`, source
`e799a7aa3dc53d8430a925ba3027b2039adca7ae`, Node `22.23.4`, format 1,
managed guard 2 and launch-consumer protocol 2.

| Installed file | SHA-256 |
| --- | --- |
| Native helper | `5db9257fd1b65bd5622461aede4a50ae2c7c0df553d7681aac1be9bf89b537a5` |
| Service | `217dd62a435f92f66650d79c37b9f16affbb44000e4d39abccddee5b8270391f` |
| Tray | `d5098d4fc528d2be4fbe741c8f7bcae69a8e734812222d7635cf302c67b3e63a` |

All three match their manifest digests. `Get-AuthenticodeSignature` reported
`Valid`, the exact UnlikeOtherAI legal publisher and a timestamp certificate.
This inspection did not run SignTool, inspect the profile EKU, launch a native
command, or establish this candidate's compatibility.

The installed source and this branch have different service pipe/security,
Windows common release, peer-inspection and update-admission implementations.
The installed source has `peer_inspection.rs`, `pipe_io.rs` and
`release_directory_tests.rs` which this assigned base lacks. Parent review must
reconcile the approved protected candidate before any install. Neither an old
manifest nor an installed launcher's signature proves the new source eligible.
No extra source branches or installed artifacts were imported here.

The existing Maxis signing README and `sign.ps1` were inspected. They provide
the existing Azure publisher/profile via the machine's own interactive session,
preserve unsigned input and old outputs, and verify signatures and hashes. No
Azure token, cache or credential contents were read or copied. Signing has not
been attempted.

## Bounded qualification request

All heavy stages require the parent's serial window, no overlapping job, a
fresh 12 GiB free-memory floor, concurrency 1, compiler heaps at most 5120 MiB
and test heaps at most 512 MiB. ChatterBox tools were unavailable; the request
and concrete prerequisites were sent directly to the parent. No idle resource
reservation or memory polling was started.

The first requested tranche uses only this checkout's native source and target
directory. It does not install dependencies from another checkout, sign or
install a package:

```powershell
$env:PATH = "$env:USERPROFILE\.cargo\bin;$env:PATH"
$env:CARGO_BUILD_JOBS = '1'
$env:CARGO_INCREMENTAL = '0'
$env:CARGO_TARGET_DIR = Join-Path (Get-Location) '.artifacts/t03c/native'
cargo test --locked --release --jobs 1 --manifest-path executor/native/Cargo.toml job_run::imp::tests::explicit_job_termination_ends_children_while_the_relay_retains_a_handle -- --test-threads=1
cargo test --locked --release --jobs 1 --manifest-path executor/native/Cargo.toml session_effect::tests -- --test-threads=1
```

Subsequent dependency/build and functional qualification needs a separate window:
own frozen script-disabled installation, audited private Git producer preparation,
Prisma generation and a parent-reviewed additive custody migration. The committed
migrations currently do not create `ExecutorPrivateSessionOwner` or
`ExecutorPrivateSessionAdmission`. Fresh database gates cannot truthfully run
without that prerequisite. Do not silently borrow the old 749-migration target.
Use the existing Turbo `test:executor-private-assignments` and
`test:executor-session-effects` tasks, with an exported dedicated `DATABASE_URL`,
`TZ=UTC`, the standard fixture encryption ring and `--concurrency=1` after the
prerequisite is admitted. Preserve failures and zero-skip counts.

For a protected candidate, first resolve the installed-source difference above.
Build only the approved exact source and necessary launch consumers using the
supported Node 22 preparation and native release producer. Record unsigned SHA,
source SHA and build inputs before using Maxis' existing signer. Sign copies,
verify publisher, profile EKU, timestamp and SignTool, then produce the manifest
from those final bytes and seal the final launch-consumer hashes. The parent
must approve the actual protected installation/service plan before it runs;
the current assignment does not authorize changing the daily service or durable
machine fences. No manual registry, custody-state or manifest substitution is
an alternative to the supported package path.

The signed journey must enter the fixed CLI through `managed-runtime`, then the
normal admitted coding bridge and host. Configure only disposable synthetic
provider programs and workspace/state; use real signed owning-route checks.
Exercise native launch, revoked input, active deferred Codex input, crash before
and after outcome, ConPTY, guard lifetime and descendant clearance. Record exact
helper/manifest/service/runtime hashes and process generations. The existing
development-Node TypeScript tests cannot be launched as a substitute fixed CLI
bundle. No generic managed test loader or personal provider is authorized.

## Tool-worker handoff

This tranche adds no new public tool or user-visible operation. All surfaces
must enter the existing admitted operation; the private signed authority route
and native control pipes are internal enforcement, never callable tool bypasses.

| Canonical operation | Input/result and mode | Authority and retry |
| --- | --- | --- |
| `session_start` | Existing managed bridge arguments; finite result with exact new session, immutable `startEvidence` and `request_and_host_created` phase | Fresh original control custody and accepted command; preserve command ID. Missing host outcome stays uncertain and cannot relaunch on replay. |
| `session_send`, `session_interrupt`, `session_close`, `session_answer`, `session_review` | Existing method arguments and finite scoped result | Exact admitted session/generation, current control custody and signed execute/publish checks. Every deferred effect retains its own original carrier. Never substitute another command on timeout. |
| `session_list`, `session_status`, `terminal_read` | Finite managed selection/result; list at most 32 admitted identities with explicit next cursor | Read purpose, exact original-session admission, selected-team/current caller checks. A cursor grants nothing. This managed provider filter is not the T3/Codex/Claude source filter or complete historical catalog. |
| `session_view` / bridge `session_conversation` | Existing captured requester lease and bounded viewer frames | Read-only exact session; reconsume at collection and final publication. Not an unlimited JSON transcript result. |
| `session_user_action` | Existing finite action; narrows to the exact send/interrupt/answer operation | Original action-bound control carrier; viewer/read admission cannot renew custody. |

The public types are in `packages/protocol/src/executor-session-authority.ts`.
Private preparation/consumption is in `executor-session-command-authority.ts`,
`executor-session-authority-check.ts` and `executor-session-view-authority.ts`.
`callSessionSurface`, `validateScopedCodingResult` and the effect broker preserve
the same boundary for the existing transports. WebMCP and internal/external MCP
registrations belong to their dedicated owners. None was added or executed here.

The inherited private registration hunks are `api/package.json`,
`packages/executor-manage/package.json`, `packages/team-admin/package.json`,
`worker/package.json`, `turbo.json` and the custody signpost in `AGENTS.md`.
The inherited public registrations are `package.json`,
`scripts/turbo.public.json`, protocol exports and its `AGENTS.md` signpost.
These came from the specifically assigned preserved commits. The continuation
adds no new root task or package manifest hunk. Parent integration must reconcile
those shared registrations with sibling work; do not overwrite an integrated
registry with this branch's whole file.

## Checks actually performed

Git merge/source and manifest comparisons, old-draft SHA-256, scoped diff checks,
Node 24.19.0 builtin TypeScript syntax checking with a 128 MiB heap, and Rustfmt
on the changed native file. These are static checks only. No dependency install,
Turbo, Cargo, database, signing, native launch, browser or provider journey ran.
No new rendered UI is introduced. Keep this continuation unqualified until the
requested native gates and actual protected synthetic journey have evidence.

## Awaited protocol and child-clearance continuation

Public source commit `dc2986c8e7239c3ff93027dc42a4c349f38b03f9` is pushed on
`t3/t03c-custody-continuation`. It remains source-only. The private executor pin
is still `7bfc7da24ecc5908004c367e6f21121ad3c83bd8`.

Production interfaces in `executor/src/coding-session/agent-process.ts`:

- `AgentProcess.writeProtocol(text): Promise<void>` awaits an actual receiver
  outcome or pipe callback. `agent-process-input.ts` orders it with ordinary
  writes and end-input. Failure closes the input lane; late acknowledgement
  does not authorize replay or another write.
- `AgentProcess.exited: Promise<AgentProcessExit>` returns separate `code` and
  `clearance: 'stopped' | 'unknown'` fields.
- `confirmHostExecutionStopped(snapshot?, effect?): Promise<boolean>` is
  mandatory, including for children without a personal lease. Positive
  `stopTree` proof precedes release. Unknown may be retried as clearance only.
- `AgentProcessStopUnproved(identity?, spawnedPid?)` preserves startup stop
  debt. A PID without a birth identity is evidence of debt, never safe authority
  to signal a later process. Missing proof support refuses before spawn.

`CodexAppConnection.respond` and `respondError`, Claude automatic replies and
`SessionRequestBook.withdraw`/`withdrawAll` now await their acknowledgements.
Withdrawal failure records `delivery_unknown`. Managed drivers retain unknown
identities and cannot report completed close or silently replace the child;
host recovery and supersession also require positive clearance. POSIX sweeps
remain unknown. Original T3 adapters consume the low-level process interfaces;
the existing Nessie Codex/Claude drivers are not an original engine replacement.

Authored fixtures cover ordered acknowledgements, child exit before reply ACK,
late callbacks, expired queued authority, automatic-request rejection, delayed
Codex result/error acknowledgement, uncertain withdrawal, refusal followed by a
late permit, missing stop proof, unknown birth identity and unleased natural
exit. The existing actual signed-route revocation/native fixtures remain in
the private effects gate. No new test, compiler or native job has run. Only
Node 24.19.0 builtin syntax probes (128 MiB), JSON parsing and Git diff checks
ran. The public `package.json` hunk adds one file to the existing
`test:executor-private-assignments` task; it is the sole new shared registration.

Broker and authentication workers are explicit dependencies for
`requestT3EffectAuthority`. The agreed requirement is a cryptographically
verified in-process finite grant, never a raw `ExecutorT3Request`, routing DTO
or callback assertion. It must bind the exact executor, environment, thread,
provider session, epoch, runtime generation, original request digest and native
association. They own the actual signed route/receipt and per-target admission;
T03C owns the carrier and native receiver binding. Integration must retain the
original request types. No T3 producer is claimed by this intermediate commit.

The runtime subsequently confirmed that
`ProviderCredentialReferences.resolve(namespace, bindingId)` has no original
native caller or authoritative association mapping. It stays unbound. Cursor
uses the original host credential seam; the separate T3-owned Codex ChatGPT
token store is excluded. No grouping hash, native-ID substitution, parallel
credential store or human identity inference is permitted.

No native start or heavy lane is granted. The installed `e799a7aa...` service
security reconciliation remains necessary before a concrete compatible signed
candidate can be reviewed. Nothing in the new transport interfaces authorizes
replacing the daily service, downgrading it, signing or installing now.

### Signed T3 producer agreement

Broker commit `14d3958334208a6c632554767c34326cc9c22d9a` supplies
`T3EffectGrantReferenceSchema`/`T3EffectGrantReference` through
`@nessie/executor-protocol/t3-session` and `VerifiedT3EffectGrant`,
`assertVerifiedT3EffectGrant`, `createT3EffectAuthorityClient` in
`src/t3-effect-authority-client.ts`. The client takes `()=>ExecutorLocalState`;
`issue(selection, signal?)` and `request(reference, signal?)` return verified
finite grants with immutable `.reference`, `.issuerOrigin` and `.consume()`.
The exact committed sources were read via GitHub's contents API. No sibling
commit was cherry-picked, copied into this checkout or treated as integrated.

T03C now authors `requestT3EffectAuthority(directory, verifiedGrant, signal?)`,
the managed/T3 carrier union, exact target/operation comparisons, issuer-origin
binding and native receiver support against those exports. It reconsumes from
the protected directory's current enrollment, checks state again after the
response, and never takes a caller-selected backend factory. A raw inherited
reference can only prepare a carrier that still needs signed consumption.
The native private channel binds issuer origin in each wire digest; its managed
host performs the protected-state comparison and actual owning-route request.

The grant binds the signed offer's `hmac-sha256` request digest, not a locally
invented digest of the input. Original IDs and all four native association
fields remain separate. `session-requests.ts` and `host-effect-intent.ts` reject
T3 carriers, so the managed queue cannot replace the original request lane.
The actual private issuer's T08 admission composition, paired offered lane and
original adapter runtime still require parent integration and qualification.

`t3-session-effect.test.ts` adds forged-object/callback refusal, identity and
native-association substitution, issuer changes, expiry and revoked/late
permit cases to the existing public custody gate. Native target-matching cases
are scoped under `session_effect::scope::tests`. Both are authored and unrun.
The only additional shared registration is that test file in the existing
public `package.json` task. No private manifest or executor pin changed.

Public carrier/receiver commit:
`54a05caf625d6d080c402a6968099759c0511843`, pushed on the same task branch.
It depends on the broker exports above; successful compilation is not claimed
in this checkout before parent integration. The private start-replay fixture
now explicitly parses its managed scope after `SessionEffectAuthority.scope`
became a managed/T3 union. That fixture is also unrun.

The next requested serial tranche, after parent dependency integration and
its explicit lane grant, is the public custody gate from this checkout's
`executor/` directory:

```powershell
$env:NODE_OPTIONS = '--max-old-space-size=512'
$env:TURBO_CONCURRENCY = '1'
pnpm exec turbo run test:executor-private-assignments --config=scripts/turbo.public.json --concurrency=1
```

The task retains its build prerequisites. `scripts/compile.mjs` explicitly caps
the compiler child at 5120 MiB; test Node remains at 512 MiB. This requires this
checkout's own frozen, script-disabled dependencies and the ordinary source
preparation first, in a separately granted preparation window if absent. Never
borrow sibling `node_modules` or generated outputs. Use the assigned dedicated
`DATABASE_URL` for package qualification; this public fixture set itself does
not access a database. Leave the protected UOA and PG ports untouched.

Request the native `session_effect::` filter separately using the already
documented `cargo test --locked --release --jobs 1 --manifest-path
executor/native/Cargo.toml session_effect:: -- --test-threads=1` command and this
checkout's ignored target directory. It covers both target matching and issuer
frame continuity, not a signed launch. Reserve no idle lane. Maxis must have
at least 12 GiB free at actual start, with one heavy job. The leased/unleased
process, live-session and actual signed private-route gates follow only after
their own prerequisites and bounded windows are granted.
