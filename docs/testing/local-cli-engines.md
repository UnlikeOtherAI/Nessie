# Claude Code and Codex on a computer — focused gates

Nessie's side of the computer's CLI engines
([standard](../standards/local-ollama-agents.md#claude-code-and-codex-on-a-computer),
[wire contract](../../executor/docs/local-cli-engines.md)). Run on Maxis with a
migrated disposable database exported as `DATABASE_URL`:

```sh
pnpm exec turbo run test:local-cli-engines --filter=@nessie/api --filter=@nessie/worker \
  --filter=@nessie/team-admin --filter=@nessie/admin
```

It covers:

- the signed `executor-cli-host` registration: offer, withdraw with each
  reason, re-offer, one host per engine and account, a reasonless withdrawal,
  a revoked host, a forged key and a fenced epoch refused, and a withdrawn
  host refused a new challenge;
- the picker option ("Claude Code on {computer}", where prompts go), its
  signed-out (greyed) and paused-computer states, and Save's ordinary context
  budget with no context question;
- agent availability `ready`, `signed_out`, `paused`, `turned_off` and
  `model_missing` (not installed);
- the heartbeat never storing the computer's Pause on the host, and the
  owner's host list showing the engine until it is turned off;
- a real worker dispatch to the CLI host with no output cap, the agent's
  effort, and the engine named on usage, and run refusals in plain words;
- the host's refusal codes as notices, and the picker's localized labels.

Not covered here: a real Claude Code or Codex turn through a paired computer
(the computer side's `//#test:cli-engines` runs a stand-in CLI), and §11
sessions on CLI attempts, which Nessie does not send yet.
