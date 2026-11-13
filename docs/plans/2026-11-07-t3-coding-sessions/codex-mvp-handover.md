# Codex executor MVP handover

Deliver only Codex inference and interactive Codex sessions through executors.
Verify that a Nessie agent receives a real Codex response through its selected
paired executor. The user flow is: select an executor, start a Codex
session, send a prompt, receive streamed inference, send a follow-up, and
cancel/close.

The two Codex flows now pass through the real browser entry points on Maxis:
a Personal Assistant receives inference from its selected paired Computer, and
Dev starts an interactive session that accepts follow-ups, interrupts, recovers
and closes. These checks use source/debug candidates and the person's existing
Codex sign-in. They do not establish a signed installation or production release.
The [qualification record](../../testing/codex-mvp-qualification.md) names
the exercised revisions and limits.

Protected T3 `open` still refuses; the Codex MVP uses the existing ordinary
Codex driver and does not activate that separate protected runtime.

Start with the existing inference path in `executor/src/local-cli-engine-manager.ts`
and `local-inference-supervisor.ts`, and the existing managed Codex session path
in `executor/src/coding-session/codex-driver.ts` and `managed-bridge.ts`.
Trace the supported Nessie entry point through the paired daemon and fix only
the wiring or bugs that prevent these two outcomes. The protected T3 entry lives
in `executor/src/t3-session/runtime/protected-runtime.ts` and `protected-entry.ts`;
its original activation remains unfinished. Establish which path the MVP needs
before extending that engine. Use real host services and existing authorization.

Keep current authentication, selected-team isolation and execution authorization.
Use the existing Codex authentication path. Defer Claude, 1Password integration,
history/fork, optional features and unrelated architecture.

Batch implementation and self-review, then run one focused validation batch.
Fix failures and rerun only affected checks. Demonstrate the real flow through
the supported user entry point, report the exact revision and outcome, then
merge green PRs and release through the existing workflow. No screenshots needed.
