# Runtime composition handoff

The runtime worker owns private worktree
`C:/Users/ondre/.t3/worktrees/Nessie/t3-0fca51f3`, branch
`t3/t3-session-runtime`, from private
`426cafa72642f6addd72712779e3da639bb26084` and public
`7bfc7da24ecc5908004c367e6f21121ad3c83bd8`. Public source is on
`t3/session-runtime-composition`. The coordinator owns integration and the
executor gitlink; this worker does not advance it.

Public source checkpoint: `d91ebd88f6d09507a3076da810b5627907db0c37`,
pushed immediately on `t3/session-runtime-composition`. The private commit
records documentation and registration only; its gitlink remains the base pin.

The [public runtime guide](../../../executor/docs/session-runtime.md) describes
the runtime factory, original recovery/worker/teardown ordering, required
ProviderHost/native tags, durable state resolver and SQLite writer. These are
authored internal building blocks, not a runnable immutable executor child.
No runtime operation slot, UI, WebMCP or MCP capability is enabled.

Missing bindings are the admitted native generation/lifetime/clearance producer;
the opaque ProviderHost credential-control refactor and Codex/Claude child,
SDK and history adapters; original provider session, turn, request, settings,
project/checkpoint and cleanup/finalization owners. The factory retains those
required ports. Managed-start evidence alone cannot establish safe recovery or
release. Execution waits for coordinator-integrated prerequisites rather than
consuming isolated sibling branches.

Shared registration hunks are public `package.json` (one test command),
`scripts/turbo.public.json` (its root build prerequisite),
`packaging/session-engine/core/Engine.ts` and `library-inputs.json` (three exact
core exports), plus private `turbo.json` (the equivalent package gate).
Existing packaging globs cover new core files; executor source remains an
ordinary generated-package consumer. No source transform, source pin, privacy
patch, compiler configuration or dependency version changes.

Builtin Node 24.19.0 syntax checks at 384 MiB and Git diff checks ran. No install,
compiler, test suite, SQLite fixture, server/browser, native build, provider or
retained source ran. The public guide gives exact qualification commands.
Full startup/shutdown/recovery and the user journey remain unverified and blocked
on real provider/native composition.
