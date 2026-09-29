# Prepared runs — measuring the wins

How the "Measurable wins" of
[the prepared-runs plan](../plans/2026-09-29-prepared-runs/delivery.md#measurable-wins)
are read from a Nessie database, per lane and per inter-run gap, and the
baseline they are measured against. Every number comes from rows that exist;
nothing is estimated in the head.

## Baseline

| Win | Lane | Gap | Now | Measured on |
| --- | --- | --- | --- | --- |
| Cache reads on follow-up runs | `anthropic-messages` (Claude via Ledger) | under 5 min / 5–60 min / over 60 min | **not yet measured** | — |
| Cache reads on follow-up runs | `chat-completions` (OpenAI via Ledger) | under 5 min / 5–60 min / over 60 min | **not yet measured** | — |
| Cache reads on follow-up runs | `kimi` | under 5 min / 5–60 min / over 60 min | **not yet measured** | — |
| Input tokens per turn | each lane | — | **not yet measured** | — |
| Model rounds per tool-using turn | — | — | **not yet measured** | — |
| Time to first useful tool call | — | — | **not yet measured** | — |

The mock LLM reports no cache tokens, so the baseline needs a real provider
on each lane. Fill the table by running the script below against the
database the runs landed in, once per stage of the rollout, and keep the
earlier rows: the gain is the difference.

### What the live baseline needs (the operator provides)

- **A Ledger key scoped to the lanes.** `NESSIE_MODEL_API_KEY` must hold the
  Anthropic service with its `messages` endpoint, the OpenAI service with
  `chat/completions`, and Kimi, so the catalogue lists all three
  (`GET /v1/models` on Ledger, `endpoints` per model).
- **`max_output_tokens` published on Ledger's Claude models.** The Messages
  protocol requires `max_tokens`, and the worker takes it from the Ledger
  catalogue's advertised ceiling (`findLedgerModelOutputTokenCap`), as Kimi's
  lane does. A Claude model whose Ledger row publishes none cannot run on the
  lane; the run's error names the model and the missing field. Set it on the
  Ledger model rows (Claude Sonnet and Haiku 4.5: 64,000; Opus: 32,000 as
  Anthropic documents them).
- **The request shape chosen on Admin › AI models.** Ledger lists Claude as
  Messages only, so each Claude pair the baseline uses must be set to
  "Anthropic Messages" on the organisation's catalogue before an agent can be
  pinned to it ([the standard](../standards/inference-model-availability.md#request-shape--how-runs-reach-a-pair)).
- **Scripted conversations that cross the window.** One agent per lane, one
  thread each, at least forty person turns so the stepped window advances
  twice, with a tool-using turn every few messages and a question about a fact
  from before the first advance. Runs must follow each other inside five
  minutes for the "under 5 min" bucket and be left an hour for the last.
- **Real-provider setup** as in [local CTO verification](local-cto.md): a
  dedicated database, the worktree's own ports, the API with its embedded
  worker.

## The script

```
node scripts/prepared-runs-baseline.mjs --database-url postgres://… [--since 2026-09-01] [--organization <uuid>]
```

Read-only. It prints one table per win below; `DATABASE_URL` stands in for
the flag. It needs the `pg` package the API depends on, so run it from a
checkout that has been installed.

## The SQL, per win

Every query takes `$1` = the earliest `occurred_at` to count and `$2` = an
organisation id or `NULL`.

### The run's first call, its lane and its gap

The base every cache and token number is read from: one row per run, the
run's **first `chat` row** in `token_ledger_events` (the prompt's first call;
utility calls come later in the run), its lane, and the gap to the previous
run on the same conversation key — thread, reply root, agent — which is the
checkpoint's key. No ledger row records the lane, so it is read back from the
pair's request-shape decision and the provider.

```sql
WITH first_calls AS (
  SELECT DISTINCT ON (e.run_id)
    e.run_id, e.organization_id, e.provider, e.model, e.occurred_at,
    COALESCE(e.input_tokens, 0) AS input_tokens,
    COALESCE(e.cache_read_tokens, 0) AS cache_read_tokens,
    e.billing_source
  FROM token_ledger_events e
  WHERE e.run_id IS NOT NULL
    AND e.operation_type = 'chat'
    AND e.occurred_at >= $1::timestamptz
    AND ($2::uuid IS NULL OR e.organization_id = $2::uuid)
  ORDER BY e.run_id, e.occurred_at ASC
),
lanes AS (
  SELECT f.*,
    CASE
      WHEN m.request_shape = 'anthropic-messages' THEN 'anthropic-messages'
      WHEN f.provider = 'kimi' THEN 'kimi'
      WHEN f.billing_source = 'personal_subscription' THEN 'subscription:' || f.provider
      ELSE 'chat-completions'
    END AS lane
  FROM first_calls f
  LEFT JOIN inference_providers p
    ON p.organization_id = f.organization_id AND p.provider_key = f.provider
  LEFT JOIN inference_models m
    ON m.provider_id = p.id AND m.model = f.model
),
gaps AS (
  SELECT r.id AS run_id,
    r.created_at - LAG(r.finished_at) OVER (
      PARTITION BY r.thread_id, COALESCE(r.reply_root_message_id::text, 'none'), r.agent_id
      ORDER BY r.created_at
    ) AS gap
  FROM runs r
),
lanes_and_gaps AS (
  SELECT l.*, g.gap,
    CASE
      WHEN g.gap IS NULL THEN 'first run'
      WHEN g.gap < interval '5 minutes' THEN 'under 5 min'
      WHEN g.gap < interval '60 minutes' THEN '5–60 min'
      ELSE 'over 60 min'
    END AS gap_bucket
  FROM lanes l
  JOIN gaps g ON g.run_id = l.run_id
)
```

### Cache reads on follow-up runs

`cache_read_tokens / (input_tokens + cache_read_tokens)` on the first chat
row, averaged per lane and gap bucket. The target is ≥ 0.8 on follow-ups
under five minutes on the `anthropic-messages`, `chat-completions` (OpenAI)
and `kimi` lanes; the "first run" and "over 60 min" rows are the cold rows,
reported beside and never averaged in.

```sql
SELECT lane, gap_bucket, COUNT(*) AS runs,
  ROUND(AVG(cache_read_tokens::numeric / NULLIF(input_tokens + cache_read_tokens, 0)), 3) AS cache_share,
  ROUND(AVG(input_tokens + cache_read_tokens)) AS avg_prompt_tokens
FROM lanes_and_gaps
GROUP BY lane, gap_bucket ORDER BY lane, gap_bucket
```

### Input tokens per turn

`input_tokens + cache_read_tokens` on the first chat row, per lane. The
target is a fall of at least 20% on tool-using turns, and a curve that grows
linearly to the trigger and falls once.

```sql
SELECT lane, COUNT(*) AS runs,
  PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY input_tokens + cache_read_tokens) AS p50_prompt_tokens,
  PERCENTILE_CONT(0.9) WITHIN GROUP (ORDER BY input_tokens + cache_read_tokens) AS p90_prompt_tokens
FROM lanes_and_gaps
GROUP BY lane ORDER BY lane
```

### Model rounds per tool-using turn

Until run preparation records `run.timing.catalogRounds` (N4), a round is a
`tool_catalog` call in `tool_calls`; the runs counted are those that called
any other tool. Today about two per turn; the target is at most 0.5, and zero
for a Task Set item.

```sql
SELECT PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY catalog_rounds) AS p50_catalog_rounds,
  ROUND(AVG(catalog_rounds), 2) AS avg_catalog_rounds, COUNT(*) AS tool_using_runs
FROM (
  SELECT c.run_id,
    COUNT(*) FILTER (WHERE c.tool_name = 'tool_catalog') AS catalog_rounds
  FROM tool_calls c
  JOIN agents a ON a.id = c.agent_id
  WHERE c.started_at >= $1::timestamptz
    AND ($2::uuid IS NULL OR a.organization_id = $2::uuid)
  GROUP BY c.run_id
  HAVING COUNT(*) FILTER (WHERE c.tool_name <> 'tool_catalog') > 0
) per_run
```

### Time to first useful tool call

Until `run.timing.firstUsefulToolMs` exists (N4), the first non-catalog tool
call's `started_at` minus the run's start. The target is one round less on
every preloaded turn.

```sql
SELECT PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY first_useful_ms) AS p50_ms,
  PERCENTILE_CONT(0.9) WITHIN GROUP (ORDER BY first_useful_ms) AS p90_ms, COUNT(*) AS runs
FROM (
  SELECT r.id,
    EXTRACT(EPOCH FROM (MIN(c.started_at) - COALESCE(r.started_at, r.created_at))) * 1000 AS first_useful_ms
  FROM runs r
  JOIN agents a ON a.id = r.agent_id
  JOIN tool_calls c ON c.run_id = r.id AND c.tool_name <> 'tool_catalog'
  WHERE r.created_at >= $1::timestamptz
    AND ($2::uuid IS NULL OR a.organization_id = $2::uuid)
  GROUP BY r.id, r.started_at, r.created_at
) per_run
```

### Run timing

The per-run inference and tool counts the terminal transition records as a
`run.timing` task event, for reading the rounds and the wall clock beside the
numbers above.

```sql
SELECT COUNT(*) AS runs,
  PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY (payload->>'inferenceCount')::numeric) AS p50_inference_count,
  PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY (payload->>'toolCount')::numeric) AS p50_tool_count,
  PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY (payload->>'inferenceMs')::numeric) AS p50_inference_ms
FROM task_events
WHERE event_type = 'run.timing' AND created_at >= $1::timestamptz
```

### Not measurable yet

- **Preload waste** (`preloadedUsedCount / preloadedCount`) reads
  `run_preparations` and `run.timing`, which N4 adds.
- **Compaction latency, method and cost** and **nothing a person said was
  dropped** read the `run.context.compacted` event and the ledger's
  `context-compaction` component, which N6 and N7 add.
- **Skills** read a preparation's pick and its probability, which N9 adds.

Each row gains its query here in the PR that adds its source.
