# T03C transport qualification: integration remains blocked

The native Job/ConPTY and agent-guard transports are implemented and pushed.
They carry each original operation over an inherited private channel, challenge
the exact frame, consume the existing signed authority route, and acknowledge
the actual effect. Deferred Codex commands retain their own carrier. Start
replay precedes new-launch roots and quota checks. No importer, catalog, UI or
general gateway changes are included.

This is not full runtime qualification. Four Windows transport/active-provider
handler tests still fail during launch. The unsigned release helper cannot
acquire protected host custody. Do not advance the integration executor pin.

## Revision and environment

- Exclusive checkout: `C:/Users/ondre/.t3/worktrees/Nessie/t3-8c00bf26` on Maxis.
- Both branches: `t3/t03c-session-custody`.
- Public source: `244ebb46dee2c4ea441173c2fb9a0eae25570d11`.
- Private source: `d8967174b7ac2f8608790728331f7fb54bd35157`.
- Node `v24.19.0`, pnpm `10.22.0`; own frozen dependencies and Cargo cache.
- Own locked release helper SHA-256:
  `38a00d6ce0f199ee86e13f46275952625a18e4631a0745e121a6b6ff6541d981`.
- Disposable Postgres targets on port 56583: `t03c_effects_transport_v1` and
  `t03c_effects_upgrade_v1`. Both received all 749 normal Prisma migrations.
  DATABASE_URL was exported for each database test command.
- Heavy jobs ran one at a time after a fresh 12 GiB memory-floor check, with
  concurrency/jobs 1 and Node heaps capped at 5120 MiB. Resource records and
  raw logs remain under `.artifacts/t03c`; ChatterBox was unavailable.

## Executed gates

| Command | Actual outcome | Evidence |
| --- | --- | --- |
| `cargo build --locked --release --jobs 1 --manifest-path executor/native/Cargo.toml` | Passed at final public source | `transport-cargo-release-244ebb4.log` |
| `cargo test --locked --release --jobs 1 --manifest-path executor/native/Cargo.toml session_effect::tests -- --test-threads=1` | 4 passed at final public source | `transport-native-tests-final.log` |
| Same Cargo command with `--test job_run` instead of the unit filter | 0 passed, 5 failed before launch: `EXECUTOR_PERSONAL_STATE_RELEASE_REJECTED` | `transport-native-containment.log` |
| `pnpm exec turbo run test:executor-session-effects --filter=@nessie/api --concurrency=1` | Intermediate run: 18 passed, 4 failed, zero skipped; private fb6e04e/public 244ebb4, intermediate c37dbac helper | `transport-effects-2.log` |
| Final combined command below | Public 7/7, private 35/35, API 8/8, worker 4/4; effects 18 passed and 4 failed; zero skipped everywhere, overall exit 1 | `transport-final-gates.log` |
| Same Turbo task with only `--filter=@nessie/api` and fresh upgrade target | 8/8, zero skipped at intermediate private 88e83ab; includes both old-schema regressions | `transport-api-upgrade-final.log` |
| `pnpm exec turbo run typecheck lint --filter=@nessie/executor --concurrency=1` | Passed at final public source | `transport-executor-types-lint-4.log` |
| `pnpm exec turbo run typecheck lint --filter=@nessie/api --concurrency=1` | 126 tasks passed at final private source, including private custody and worker lint/types/build prerequisites | `transport-api-types-lint-opaque.log` |

Final combined command, run with the final source tuple and helper hash above
against `t03c_effects_transport_v1`:

```text
pnpm exec turbo run test:executor-private-assignments test:executor-session-effects --filter=@nessie/executor --filter=@nessie/executor-manage --filter=@nessie/api --filter=@nessie/worker --continue=always --concurrency=1
```

The four remaining failures are native launch before/after outcome, revoked
native input, and provider-active deferred Codex delivery. They fail establishing
the transport; they do not prove those effects occurred or were correctly
blocked at the receiver. The separate native containment run identifies the
release-custody prerequisite before CreateProcessW. Positive guard/ConPTY and
installed managed-launch journeys remain unverified.

The corrected replay fixture uses a valid quota of one with an occupied session,
not an invalid zero limit. All eight before/after/conflicting/empty-outcome cases
passed against full quota and removed roots. These are explicit crash-record
fixtures, not proof of an installed successful launch. The API regression keeps
the pairing-owner administration floor: demotion returns 403, while direct and
prepared B Admin grants commit without adopting A's original session history.

Private lint cleanup changes line wrapping and removes unused bindings. The
roster producer now explicitly returns the existing opaque receipt type, so
generated package declarations retain its private identity rather than expanding
it into an incompatible structural type. Runtime admission and `instanceof`
checks remain unchanged.

## Remaining execution prerequisite

An adjacent own helper and Node satisfy the development ACL runner, but do not
satisfy `managed_windows::acquire_host`. Release Job and ConPTY creation require
the helper's compiled publisher EKU, trusted Authenticode release, selected
protected runtime manifest and compatible custody service/managed parent.
Signing an isolated EXE alone does not supply those facts.

Prepare a source/hash-pinned candidate with the existing Windows publisher pin;
sign through the established Azure identity; verify publisher, profile EKU and
timestamp; stage the final signed runtime and launcher hashes in its immutable
manifest; install through the supported protected release/service path. Run the
synthetic signed-route transport fixtures from that admitted managed runtime,
with their dedicated database and synthetic folders. Do not borrow a sibling
binary, override helper discovery, disable custody or use a personal provider.
Then rerun native launch/input/crash, active queued Codex, guard and ConPTY
journeys and the focused effects gate. Installed personal custody and exact
per-machine catalog membership/order remain separately unqualified.

## Preserved state

All 12 private and 15 public recovery files remain accounted for by the recovery
manifest and prior verified recovery commits. The failed checkout and parent's
hashed snapshot were not modified. Draft 04000 remains untracked and unfrozen,
SHA-256 `9a091bbed4f0e8b7a128f84415d9a419be56c758b0735fe9c6663b5a63a0976d`.
The preserved incompatible-migration manifest retains SHA-256
`5d596c5563cf7b8fff8e711b0d42cc6e153eb7c02eebe6db2d4073431a848894`.
The private committed executor pin remains historical baseline
`5688c25c2d9cfa90cc9cf0d84de0403e95cbf0ed`. No PR, main merge or pin update occurred.

PRIMARY is released at handoff. No heavy job remains running. Disposable
databases, own helper/dependency outputs and all evidence are retained. Subsequent
documentation-only commits do not change the exercised source tuple above.
