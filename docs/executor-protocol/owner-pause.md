# Owner pause

Back to the [executor protocol overview](overview.md#43-phase-1-daemon-presence).
The product contract is
[Nessie Computer](../../executor/docs/plans/2026-11-08-nessie-computer.md#42-pause).

## Paused on the computer

A heartbeat also carries `ownerPaused: true` exactly while the computer's
owner has paused that team in Nessie Computer; the field joins the signed
payload only when present, so an unpaused daemon signs what an older one
did. Nessie stores it as `Executor.ownerPausedAt` (from the first paused
heartbeat, cleared by the first heartbeat without it), keeps the status
`online`, answers availability with `owner_paused` and places no ticket work
there (`executorTakesWork`), and shows **Paused on the computer** — distinct
from its own `paused` status, **Turned off**.

The owner's pause is enforced by the computer itself (`EXECUTOR_OWNER_PAUSED`
for every new command); Nessie's side only stops offering it. Code:
`packages/executor-manage/src/executor-daemon.ts` (storage),
`availability.ts` (`owner_paused`), `executor-liveness.ts`
(`executorTakesWork`), and the admin's `withOwnerPause`
(`admin/src/components/features/executors/home/computers-home-model.ts`).
