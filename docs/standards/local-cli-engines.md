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
- `modelContext` gives a CLI model `LOCAL_CLI_CONTEXT_TOKENS` (100,000, below
  the smallest window in use): the owner is never asked to enter
  a context, and `enterModelContext` refuses one. The binding's
  `capabilitySnapshot` records `cliEngine`.

## Attempts and refusals

- For an unstarted, agent-owned ticket job, a previously ready CLI seen in
  the five minutes before enqueue can qualify for a short wait. The queue
  redelivers the same job at most every 30 seconds for up to three minutes
  from run creation. Each delivery repeats admission. An old inventory
  never authorizes a request. Other conversations still fail immediately.

- A CLI poll can only pick up prompts pinned to that connection. When a new
  connection sees an earlier unissued prompt, it fails that prompt before
  admission and wakes the worker. The new connection cannot replay an old
  poll. Existing leases, results and termination receipts keep their identities.
  An active ticket can request a fresh check after a minute. It reads current
  status under the normal assignment and tool checks before taking action.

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

Personal Codex and Claude Code sign-ins serve private agents. Computer access never
grants use of a CLI account. A built-in's sole-reader choice stays private.

A team agent may run on Codex only in a team approved for it. A platform administrator
turns on **Allow shared inference in Nessie** for the exact team in
UnlikeOtherAuthenticator (Teams → the team → Access); no team has it by default. Nessie
reads that approval live (`readTeamCodexApproval`) when the picker is filled, when the
choice is prepared and saved, and at every run, the owner's own and triggers included.
Its generation is kept on the binding as `uoaTeamGrant`: turning it off, or off and on
again, ends every choice made under it and the owner chooses again. An approved team
then has two kinds of connection.

### A team agent on its owner's own Codex

Off until the agent's owner says yes, for one agent at a time. In an approved team the
picker offers it only to them (`ownCodex`, from `mayUseOwnCodexForTeam`) and asks first, because
everyone's work with the agent, and every run a trigger or ticket starts, then
spends that person's plan and its limits, with prompts going to OpenAI under
their account.

- The yes is `ownPlanForTeam: true` in the prepare request (or in
  `executorModelSelection` at creation). Without it the API answers
  `403 OWN_PLAN_CONFIRMATION_REQUIRED`; in a team that is not approved it answers
  `403 POLICY_DENIED`. It is stored on that binding's
  `capabilitySnapshot` and ends with the binding: another model, **Remove model**, a new
  owner or a visibility change all end it.
- It holds only while the agent's owner, the computer's custodian and the person who
  prepared the binding are the same person, the computer is paired with the
  agent's team, the team's approval is the one it was chosen under, and the host is
  their default Codex sign-in (`cliProfileId` null).
  `ownCodexAllowsTeam` and `teamCodexPairingMatches` decide at Save, at admission and
  again at dispatch; `guard_team_agent_inference` holds the same line in the database.
- Claude Code, added accounts, ChatGPT connections and subscriptions stay private-only.
- Codex being off or signed out is reported as that (`localCliEngineRefusal`), not as
  a missing permission, and the agent carries on when it is back.
- Runs nobody is present for need the owner signed in to Nessie somewhere in that team,
  as for any saved local choice.

### A team Codex API profile

To bill an OpenAI project instead of a person, the computer owner provisions a dedicated OpenAI
project service account using `nessie-computer ai local add-team "Project Codex" --team "Team"`
with the key on standard input. The owner chooses this profile on their team agent.
OpenAI bills the project. Computer access and the project's credentials stay private.

Nessie checks the active agent, custodian, selected pairing and both grant generations
before saving and again at dispatch. An unavailable authority blocks the request.
Withdrawing either grant invalidates the saved selection even after reapproval.
An authorized editor can remove or replace it. Removal stops inference until a new
choice is made. Promotion revokes private bindings and pending selections atomically.

## Surfaces

- When reopening an agent, the picker matches its `localInferenceBindingId` against
  the agent-specific catalogue. Only an already eligible row with the binding's exact
  host, model and manifest carries that ID. An absent match shows the model as
  unavailable, even if another computer offers the same engine. A new explicit
  choice still identifies its own host and manifest.
- The model picker lists "{engine} on {computer}" under **Your computers**
  (`modelOptionLabel`), subtitled with the provider the prompts go to.
  `LocalModelNotice` says prompts and replies go to OpenAI or Anthropic under
  the owner's plan, never that they stay on the computer, and shows a
  withdrawn engine in the contract's words (`local-cli-words.ts`).
- The computer page's **AI that runs on this computer** lists the engine, and
  its dialog renders `LocalInferenceHostStatus` with `role="local_cli"`: the
  same component as local weights and ChatGPT, parameterised by role.
- The owner's `GET /api/v1/inference/local/hosts` returns `cli: { engine,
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
