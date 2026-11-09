# Codex executor MVP handover

Deliver one working flow in Nessie: select an executor, start a Codex session,
send a prompt, receive streamed inference, send a follow-up, and cancel/close.

Production `open` currently refuses. The MVP is unfinished; component test
passes do not establish a working installed session.

Start at `executor/src/t3-session/runtime/protected-runtime.ts` and
`protected-entry.ts`. Reuse the held graph in `inspection-runtime.ts`, original
`EngineGraph.activate`, and existing `codex-factory.ts`, `codex-client.ts`,
`native-launch.ts` and `codex-serialization.ts` in that runtime directory.
Finish the actual activation and entry wiring with real host services. Remove
the refusal only when the real Codex path works.

Keep current authentication, selected-team isolation and execution authorization.
Use the existing Codex authentication path. Defer Claude, 1Password integration,
history/fork, optional features and unrelated architecture.

Batch implementation and self-review, then run one focused validation batch.
Fix failures and rerun only affected checks. Demonstrate the real flow through
the supported user entry point, report the exact revision and outcome, then
merge green PRs and release through the existing workflow. No screenshots needed.
