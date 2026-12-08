# Claude Code and Codex as engines

A person who has Claude Code or Codex installed and signed in on a computer
they paired with Nessie can pin their agent's generative lane to it. It is a
[local Ollama agent](local-ollama-agents.md) in every respect except where this
page says otherwise: the same owner-host-only binding, prepare-then-Save,
team sharing, lease, receipts and socket. The worker stays the agent runtime;
the CLI answers one model turn.

The wire contract the computer already implements is the executor's
[`docs/local-cli-engines.md`](../../executor/docs/local-cli-engines.md)
(schemas in `executor/packages/protocol/src/local-cli-engine.ts`). This page is
Nessie's side of it (contract tranche D3).

## Hosts

- Each offered engine connection is one `LocalInferenceHost` of role
  `local_cli`, keyed by `(executorId, cliEngine, cliProfileId)`;
  `cliProfileId` null is the CLI's own account. Postgres keeps NULLs distinct,
  so uniqueness is the partial index `local_inference_hosts_cli_engine_unique`
  over `COALESCE(cli_profile_id, nil uuid)` (migration
  `20261109180000_local_cli_hosts`), not a Prisma `@@unique`.
- `POST /api/local-inference/daemon/executor-cli-host`
  (`api/src/routes/local-inference-executor-cli-host.ts`) is authorized exactly
  like `executor-host`: `authorizeExecutorDaemonControlCall` with the domain
  `local_inference.cli_host`, the live executor connection epoch and freshness.
  The executor's pairing fixes the organisation and custodian.
  - An offer finds or creates the host, clears a withdrawal and answers
    `{ connectionEpoch, hostId, organizationId }`.
  - A withdrawal records `cliWithdrawnReason` (`switched_off`, `signed_out`,
    `not_installed`) and `cliWithdrawnAt`, and on the first withdrawal advances
    the host's `connectionEpoch` and clears `lastSeenAt`; it answers
    `{ withdrawn: true }`, for an unknown host too.
  - A revoked host, or one whose organisation or custodian drifted, is refused
    with `409 LOCAL_HOST_UNAVAILABLE`, never `404`: the computer reads `404` as
    "Nessie doesn't offer this yet".
- `authorizeLocalInferenceDaemon` accepts a `local_cli` host with the
  executor's key as for an executor local-weights host, and refuses a
  withdrawn one. `executorLocalInferenceDaemonStillAuthorized` also fences a
  `local_cli` socket of an older host epoch, except its result and termination
  receipts.
- A `local_cli` host's resource starts with capacity 4 (its own pool): each
  turn is its own CLI process. `startingLocalInferenceCapacity` holds the
  starting number for every kind of source.

## Inventory, selection and context

- The host heartbeats one model, `cli:<engine>[:<profileId>]`, with
  `cliEngine`, `cliEngineState` and `numCtxCap: null`. Every reader that picks
  a model on a host matches `model.cliEngine` to the host's `cliEngine` (null on
  local weights), and a CLI model must be `ready`.
- `listLocalInferenceModelOptions` offers it to the custodian only, as
  `provider: 'local/ollama'`, `source: 'local'`, with `localCliEngine` and
  `localComputerLabel`. The provider is the local-device lane's routing key
  (the availability projection's protocol enum names only `local/ollama` and
  `executor/chatgpt`); the engine is what tells the surfaces apart.
- `modelContext` gives a CLI model `LOCAL_CLI_CONTEXT_TOKENS` (100,000, the
  worker's `DEFAULT_CONTEXT_WINDOW_TOKENS`): the owner is never asked to enter
  a context, and `enterModelContext` refuses one. The binding's
  `capabilitySnapshot` records `cliEngine`.

## Attempts and refusals

- `localInferenceRequestIdentity` (worker) sends a CLI attempt without
  `maxOutputTokens`, `inferenceSource` or `thinking`, with `reasoningEffort`
  when it is `low`, `medium` or `high` on every turn, and only text content.
  Nessie has no §11 run session yet, so `sessionId` is absent and the
  attempt counts under its `runId`.
- An engine's error frame code (`cli_signed_out`, `cli_not_installed`,
  `cli_unsupported`, `session_stopped`, `cancelled`, `inference_incomplete`,
  `model_changed`) becomes a `local_cli_*` failure notice naming the engine,
  the computer and, for signed out, the command (`localCliFrameError`).
- At admission a withdrawn or signed-out engine is refused in the contract's
  words (`localCliEngineRefusal`, remedy `computer`); the step to take on the
  computer is said only to its owner, and only after the team-share check, so
  an unshared teammate never learns the computer's name.
- Tool calls come back as `toolCalls` and run through the ordinary tool gate.

## Funding and sharing

The owner's own plan through their CLI sign-in: no Ledger credits and no
organisation budget alert, as for any local-device model. The ChatGPT-plan
restrictions never apply. `localInferenceTeamShareAllows` admits a `local_cli`
host like a local-weights one.

## Surfaces

- The model picker lists "{engine} on {computer}" under **Your computers**
  (`modelOptionLabel`), subtitled with the provider the prompts go to.
  `LocalModelNotice` says prompts and replies go to OpenAI or Anthropic under
  the owner's plan, never that they stay on the computer, and shows a
  withdrawn engine in the contract's words (`local-cli-words.ts`).
- The computer page's **AI that runs on this computer** lists the engine, and
  its dialog renders `LocalInferenceHostStatus` with `role="local_cli"`: the
  same component as local weights and ChatGPT, parameterised by role.
- The owner's `GET /api/local-inference/hosts` returns `cli: { engine,
  profileId, withdrawnReason }` on a `local_cli` host
  (`LocalInferenceHostListViewSchema`).
- Words live under `settingsConnections` → `localInference.cli` and
  `channels` → `agentFailure.local_cli_*`. User guide:
  nessie.works/docs/agents#model-on-your-computer.

## Verification

`pnpm exec turbo run test:local-cli-engines --filter=@nessie/api
--filter=@nessie/worker` with `DATABASE_URL` exported (the API suites are
database-backed and skip without it), plus the admin unit test
`admin/test/local-cli-model-option.test.ts`. A real turn through an installed
Nessie Computer needs a deployed Nessie and is verified separately.
