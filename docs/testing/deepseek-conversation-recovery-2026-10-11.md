# Morning Joke production failures — 2026-10-11

## Production evidence

The private Morning Joke agent was configured with `deepseek/deepseek-flash`.
Its 22:38 BST request failed at 21:39:45 UTC with
`identity_authority_unavailable`, after three queue attempts. The stored
inference ledger contains four successful DeepSeek executor calls on that
exact route.

UOA Cloud Run revision `uoa-auth-00309-78q` returned HTTP 500/503 from
`/org/me` during that run. Application logs report Prisma `P2028`:
interactive transactions expired after their 5,000 ms deadline. Later sampled
`/org/me` calls at 21:55 UTC returned 200 in about 0.2 seconds. The available
evidence establishes transaction expiry, but does not establish what made those
transactions slow.
Job-grant renewal and membership-directory requests also returned HTTP 500
in the same two-minute window; the incident affected multiple UOA endpoints.

The 22:46 BST follow-up failed at 21:47:03 UTC with
`A retained context source was revoked or cannot be traced`.
The run called `message_history({ mine: true, limit: 20 })`, which read a
September assistant message from the same private channel. Its persisted
lineage includes both the requesting person's author reference and an explicit
unknown author. The read passed a database disclosure row, including its
`messageId`, into the source sink. The receipt's original hash was valid,
but parsing its private sources removed that join field and changed the hash.
The context validator also rejected every unknown author independently of the
requester's current channel access.

## Repair and verification

The sink records only immutable channel-and-author values. Context authorization
accepts unknown private authors only with their source channel in the authorized
basis; it preserves the marker so export and sharing remain constrained.
Knowledge-version, exact message-content, team, membership and receipt-integrity
checks retain their own gates.

The focused regression reads real private message history with known and
unknown lineage, retains the result through PostgreSQL JSONB, reauthorizes its
evidence, checks the personal-account export refusal, then removes channel
membership and checks that the read is refused. A unit regression checks that
database join fields and later row mutation cannot alter a source receipt.

On Maxis, with `DATABASE_URL` pointing to a dedicated, fully migrated disposable
PostgreSQL database and `TZ=UTC`:

```sh
pnpm exec turbo run test:context-evidence --filter=@nessie/worker --concurrency=2
```

The original implementation failed both new regressions. The repair passed
all 11 context-evidence tests, with zero skips. Worker build, lint and type checking,
explicit lint of the database regression, the test-discovery gate and the
Markdown structure gate passed.
This change affects server context admission and has no UI changes.
