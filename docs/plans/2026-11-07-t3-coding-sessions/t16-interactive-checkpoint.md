# T16 interactive resource source checkpoint

The T16 worker owns `C:/Users/ondre/.t3/worktrees/Nessie/t3-27e70beb`, private
branch `t3/t3-session-interactive`, from private
`426cafa72642f6addd72712779e3da639bb26084`. Its public executor branch is
`t3/t16-interactive-resources`, based on
`7bfc7da24ecc5908004c367e6f21121ad3c83bd8`. The parent owns integration and the
private executor pin. This checkpoint does not advance that pin.

Public source checkpoint: `c056db2159afb5bc9f1969214b36182b48c285d3`, pushed
to `t3/t16-interactive-resources`. Its four focused fixture files contain 19
authored checks. None has run. Eleven source/fixture modules passed the bounded
syntax-only probe; that probe executes no imports or fixture bodies.
This includes `20c18997738a6648d2b592e68cb2e9b1404bc2fc` and
`245cd408316eb785e9983444f378faa90d8bff19`. The later commits ensure a resource
mismatch after terminal acquisition interrupts the waiting consumer, and require
the exact source fence at every request constraint check.

The public [interactive resource boundary](../../../executor/docs/t3-interactive-resources.md)
records the concrete operation/input/result, finite/stream, grant and retry
interfaces for T09 and the UI/WebMCP/MCP owners. Source implementation covers
exact target narrowing, read/operate separation, original-codec filtering,
bounded relay/PCM handling and reuse of the actual pinned terminal output
queue. Native terminal creation and browser/device/voice producers remain
unbound. No placeholder stream route or alternate authority is registered.

The worker read original Git objects at
`25bf84ab07f53f141c20239c63e383823a9d5ea0`. The read-only reference checkout's
current HEAD differs; its working files are not build inputs. No original
source patch, competing source capture or provider execution was introduced.

Shared public registration hunks for parent review:

- `packaging/session-engine/core/Engine.ts`: export original
  `TerminalOutputProtocol` from the same generated graph.
- `package.json`: `test:t3-session-interactive`, bounded to a 512 MiB test heap.
- `scripts/turbo.public.json`: gate depends on the normal executor build.
- `AGENTS.md`: one signpost to the focused boundary/gate.

Private Turbo integration should register
`@nessie/executor#test:t3-session-interactive` with `dependsOn: ["build"]` and
`cache: false`, after the coordinator integrates the public source. The T16
worker does not edit the shared private registry or advance the public pin.

No private `api/src/routes/t3-session-streams.ts` is authored against an
invented service. The assigned base contains no admitted T09 dispatcher,
resource-handle minting service or T05 terminal/resource owner. The public
document names the required symbols and original dependency paths. Final
composition must wait for parent-integrated prerequisites rather than importing
an unreviewed sibling's files or accepting an authority-shaped callback.

Verification: built-in Node 24.19.0 TypeScript transformation/VM syntax parsing
on Maxis, capped at 128 MiB, and Git whitespace checks only. No imports, package
installation, compiler, test suite, database, native launch, provider, server or
browser ran. The original-interface fixtures are authored but unrun. The
coordinator has been asked for a concrete serial qualification window. No UI
change or screenshot applies, and no manual journey is claimed.
