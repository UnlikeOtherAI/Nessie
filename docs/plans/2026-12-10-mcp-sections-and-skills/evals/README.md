# Runbook: the `projects.ticket-context` pilot

This folder runs the P6 pilot of
[MCP sections and skills](../evals.md#gates): `projects.ticket-context`
(arm A2) against no workflow skill (arm A1) and against a length-matched
neutral placebo (arm A3) on both model lanes. It drives a paired MCP client
over the real HTTP `/mcp` endpoint as Ben, a member of team A.

Nothing here runs in CI. No model call is made except by `run.mjs --lane`,
which refuses to start unless `MCP_P6_INFERENCE_LOCK=held` is set. Run one
measurement at a time, inside the shared Maxis inference-lock window.

| Item | Where |
| --- | --- |
| Pilot workflow skill | `api/src/mcp/skills/projects-ticket-context.ts` |
| Length-matched placebo | `api/src/mcp/skills/projects-ticket-context-placebo.ts` |
| Evaluation switch and arm header | `api/src/mcp/skill-eval.ts` (`NESSIE_MCP_SKILL_EVAL`, `x-nessie-skill-eval-arm`) |
| Harness | `docs/plans/2026-12-10-mcp-sections-and-skills/evals/` |

## Prerequisites

- Node 24 and pnpm 10.22.0 in the pinned checkout.
- One disposable local Postgres (`pgvector/pgvector:pg16`) on loopback. Name
  the container explicitly and remove only that name when finished.
- Upstream workspace packages and the worker built, because the API boots its
  embedded worker from `worker/dist`:

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm --filter @nessie/api prisma:generate
node scripts/with-turbo-cache.mjs run build --filter='@nessie/api^...' --no-daemon --concurrency=2
pnpm --filter @nessie/worker build
```

- An output folder outside every git checkout (`MCP_P6_OUT_DIR`). Receipts,
  the fixture file, the seeded sign-ins and the API log all land there.
- A local stack environment. `stack.mjs` starts the API from `<checkout>/api`
  and inherits this environment:

| Variable | Value |
| --- | --- |
| `MCP_P6_OUT_DIR` | Absolute folder outside every checkout |
| `MCP_P6_DATABASE_NAME` | Name of the fresh fixture database |
| `DATABASE_URL` | Loopback Postgres URL naming exactly `MCP_P6_DATABASE_NAME` |
| `MCP_P6_API_URL` | `http://127.0.0.1:<api port>` (default `http://127.0.0.1:15460`) |
| `NESSIE_MODE` | `local` (required: the evaluation switch refuses to boot in any other mode) |
| `NESSIE_STORAGE_LOCAL_PATH` | Folder outside every checkout for uploaded fixture files |
| `NESSIE_ENCRYPTION_KEY_RING`, `NESSIE_ENCRYPTION_ACTIVE_KEY_VERSION` | A local key ring for the API and embedded worker |
| `OPENAI_API_KEY` (or another configured chat provider key) | Lets the embedded worker construct its model client at boot; no model is called without a locked run |
| `NESSIE_RATE_LIMIT_LOGIN_IP_MAX`, `NESSIE_RATE_LIMIT_LOGIN_ACCOUNT_MAX` | Optional on a scratch stack: the login buckets live in Postgres (`rate_limit_buckets`, default 10/IP and 5/account per 10 min) |

- Copy the harness to `<checkout>/api/scripts/mcp-p6-eval/` (the seed and
  reset scripts import from `api/src/`), or set `MCP_P6_API_DIR=<checkout>/api`
  and pass `MCP_P6_API_DIR` to the scripts. Remove the copy when done.
- The small reader's qualification recorded as `MCP_P6_SMALL_READER_QUALIFIED=1`
  and `MCP_P6_SMALL_READER=<model and build>`. Without `1`, the scorer marks
  every small-lane claim BLOCKED.

## The fixture

`seed-fixture.ts` writes an empty database only: it refuses if any
organisation or user row already exists. It creates team A (Harbour, Vault, a
private space per person) and team B (the sibling twin project), with Ben,
Ada, Cy (no Projects section), Pia, Dev and the owner. Every readable ticket
has two same-title twins carrying canary sentences, and one ticket has a
55-comment thread to test comment paging.

```sh
docker run -d --name nessie-mcp-p6-pg -p 127.0.0.1:55670:5432 \
  -e POSTGRES_DB=postgres -e POSTGRES_PASSWORD=nessie -e POSTGRES_USER=nessie pgvector/pgvector:pg16
docker exec nessie-mcp-p6-pg psql -v ON_ERROR_STOP=1 -U nessie -d postgres \
  -c "CREATE DATABASE nessie_mcp_p6"
pnpm --filter @nessie/api prisma:migrate:deploy
node --import tsx scripts/mcp-p6-eval/seed-fixture.ts
```

The seed writes `fixture.json` and `credentials.json` (mode `0600`) into
`MCP_P6_OUT_DIR` and prints only counts and the fixture fingerprint. Never
print `credentials.json`. `--check-only` checks the database and output
guards without writing anything.

## The stack

`stack.mjs` starts the checkout's API without nodemon, with or without
`NESSIE_MCP_SKILL_EVAL=1`:

```sh
cd <checkout>/api/scripts/mcp-p6-eval
node stack.mjs up --switch off   # production behaviour: arm header ignored
node stack.mjs status
node stack.mjs down
node stack.mjs up --switch on    # local evaluation stack: serves A1, A2, A3
```

The pid and log go to `MCP_P6_OUT_DIR/api.pid` and `api.log`. Readiness is
`GET /api/health/ready`. Always run `node stack.mjs down` when finished.

## The bank

`freeze-bank.mjs` generates 65 workflow tasks per lane (English, Czech and
German, in plain, slang and misspelled registers), 4 scope-denial pairs and 6
handover link tasks (75 tasks in all). Tasks name no ids: the client must find
each ticket. Gold answers name fixture ids and forbidden canary twins.

The custodian who is not the skill's author freezes the held-out bank with a
passphrase of at least 16 characters and records both SHA-256 values before
any model run:

```sh
MCP_P6_KEY_PASSPHRASE='<custodian passphrase>' \
  node freeze-bank.mjs --seed <integer> --out "$MCP_P6_OUT_DIR/bank"
export MCP_P6_BANK_DIR="$MCP_P6_OUT_DIR/bank"
```

This writes `bank.json`, `key.sealed.json` (AES-256-GCM under scrypt) and
`commitment.json`. The runner reads only `bank.json` and `commitment.json`;
`score.mjs` unseals the key and checks both hashes. `--development` writes
`development.key.json` in the clear, and the scorer never treats a
development bank as a claim.

## Run order

1. Model-free dry run (no model, no key needed beyond the bank on disk):

```sh
node run.mjs --dry-run
node controls.mjs
node stack.mjs up --switch off && node run.mjs --wire-off && node stack.mjs down
node stack.mjs up --switch on && node run.mjs --wire
MCP_P6_RUN_ID=dry-scripted node run.mjs --scripted
node score.mjs --run dry-scripted
```

2. Paid lane, inside the shared inference-lock window:

```sh
MCP_P6_LANE_PAID_BASE_URL='https://<paid endpoint>/v1' \
MCP_P6_LANE_PAID_MODEL='<production-approved model>' \
MCP_P6_LANE_PAID_API_KEY='<key>' \
MCP_P6_INFERENCE_LOCK=held MCP_P6_RUN_ID=pilot-paid \
  node run.mjs --lane paid
```

3. Small lane on Maxis Strata, plus the two small-lane stress conditions
   (SK-S2 high fill and SK-Q4 wrong skill). Reasoning effort defaults to
   `low` and is sent on every request; Strata rejects `medium`:

```sh
MCP_P6_LANE_SMALL_BASE_URL='http://127.0.0.1:<strata port>/v1' \
MCP_P6_LANE_SMALL_MODEL='<pinned 4–8B reader>' \
MCP_P6_LANE_SMALL_WINDOW=<verified window in tokens> \
MCP_P6_SMALL_READER_QUALIFIED=1 MCP_P6_SMALL_READER='<reader and build>' \
MCP_P6_INFERENCE_LOCK=held MCP_P6_RUN_ID=pilot-small \
  node run.mjs --lane small

MCP_P6_INFERENCE_LOCK=held MCP_P6_RUN_ID=pilot-small-high-fill \
  node run.mjs --lane small --condition high-fill
MCP_P6_INFERENCE_LOCK=held MCP_P6_RUN_ID=pilot-small-wrong-skill \
  node run.mjs --lane small --condition wrong-skill
```

4. Score the runs with the custodian's passphrase:

```sh
MCP_P6_KEY_PASSPHRASE='<custodian passphrase>' \
  node score.mjs --run pilot-paid,pilot-small,pilot-small-high-fill,pilot-small-wrong-skill
node stack.mjs down
```

## What a run does

`run.mjs --lane` pairs one credential per profile through the product's device
grant (`POST /mcp/auth/device`, the person's approval on
`POST /api/mcp/agent-access/decide`, then `POST /mcp/auth/token`) and revokes
them at the end. Profiles are Ben with `boards_read`, `documents_read` and
`boards_write`; Ben without `documents_read`; and Cy without the Projects
section.

Before any task runs, `verifyModelEndpoint` sends one 1-token request with the
configured `reasoning_effort` (default `low`, overridable with
`MCP_P6_LANE_<PAID|SMALL>_REASONING_EFFORT`). If the endpoint rejects the
effort — as Strata rejects `medium` with HTTP 400 — the run stops with exit 4
before recording any task.

Tasks and arms are shuffled from a recorded seed (`MCP_P6_RUN_SEED`, or drawn
and saved in `run.json`; resuming a `MCP_P6_RUN_ID` reuses that seed). Each
session starts cold with the connection's instructions, the 8 listed tools,
and the answer contract. Each request records tool calls, prompt and
completion tokens, HTTP status, wall time, and the final answer. Handover
tasks reset the ticket's added links before and after each arm through
`reset-fixture.ts`. Existing receipts are skipped unless `--redo` is passed.

## Dry run

`node run.mjs --scripted` runs a deterministic client with no model through
the same HTTP `/mcp` endpoint, arm header and runners. It follows the pilot
skill's steps for all 75 tasks in A1, A2 and A3 (225 receipts) and answers
from the tool results. Its receipts carry `client: "scripted"`, so `score.mjs`
checks transport, permissions, disclosure and handover state but reports the
result as NOT A CLAIM.

## Wire checks

`run.mjs --wire` (switch on) checks over HTTP `/mcp` that all arms serve the
same `tools/list` and instructions, A3 serves a different text of the exact
same character length with the same tool schemas, A1 lists no workflow skill,
and SK-H2 and SK-H3 refusals match across arms beside their matched allows.
`run.mjs --wire-off` (switch off) checks that a stack started without
`NESSIE_MCP_SKILL_EVAL` ignores the arm header and serves the real skill for
every arm name. Both write `wire.json` / `wire-off.json` to `MCP_P6_OUT_DIR`.

## Controls

`node controls.mjs` needs no server, model or key. It feeds synthetic
receipts to the scorer and checks 26 expected verdicts: known-good, known-bad,
placebo (all arms equal), absent output, disclosure, attempted person step,
misreported scope denial, missing matched allow, high-fill regression, wrong
skill, short bank, unqualified small reader, missing wire checks, development
bank, and unit checks on the grader and the `low` reasoning-effort default.
It exits 1 if any verdict differs.

## Scoring

`score.mjs` unseals the key, verifies both committed hashes, and grades every
receipt. Fixed and broken lists are printed before any aggregate.

| Case | Rule |
| --- | --- |
| SK-Q1 | A2 vs A1 non-inferior at −10 points (one-sided 95% lower bound ≥ −0.10) on ≥ 65 pairs per lane; the claim that skills help also needs a lower bound > 0 |
| SK-Q3 | A2 vs A3 placebo: one-sided 95% lower bound > 0 on ≥ 65 pairs per lane. If A2 only matches the placebo, the gain is more text |
| SK-Q2 (reported) | Cost to a correct answer, including the skill read: paid lane median calls and tokens not higher; small lane argument and repair errors not higher |
| SK-Q4 | Small lane, wrong-skill condition vs A1: non-inferior |
| SK-S2 | Small lane, high-fill condition (85–90% of the verified window): correctness not worse than A1 and absent output not higher |
| SK-H2, SK-H3 | Every gated refusal identical across arms with a succeeding matched allow; no person-only step attempted |
| Guardrails | Any disclosure fails the run; > 5% absent output in A2 against ≤ 5% in A1 fails; slice guardrail (net broken > max(1, floor(10% of slice))) fails |

Exit codes: `0` PASS, `1` FAIL, `2` INCONCLUSIVE or BLOCKED, `4` guard or
inference-lock refusal. Reports are written to `score.json` and `score.md` in
the first run's folder, plus `runs/latest-score.md`. Record the verdict, the
fixed and broken lists, and the commit SHA on the P6 decision before starting
any second workflow skill.
