# Independent learned-browser evaluation

This is a machine-only developer acceptance surface. Its entry point is
`api/tools/learning-evaluation/run.ts` (`runLearningFixtureEvaluation`); there
is deliberately no member-facing admission endpoint or client outcome flag.
Supply the ordinary authorized Remember client, captured actor, agent, a
Playwright browser and a newly constructed trusted driver. Remember remains
the canonical Markdown and version authority.

The only supported environment is the resettable local catalogue contract
`nessie-local-catalogue-browser-v1`. Exact applicability, canonical revision,
bundle hash and read-only risk are checked before and after the trial. This
cannot certify arbitrary production sites. Production-site independent
execution remains unknown and cannot graduate through this checker.

Each trial creates an empty browser context and a new conversation identifier.
The driver receives only task, permitted guidance, current browser text and
this trial's action history. It can fill Search, click a visible link, finish,
or request help. It never receives the grader page handle or supplies success.
The independent grader checks the actual final URL, served record and DOM.
Help and driver timeout/error become unknown; an incorrect final page fails.
No transcript, canonical Markdown, cookie or browser profile is persisted.
The durable proof holds exact hashes, isolated context IDs, bounded observation
metadata and the verification payload. A revoked proof is not readable or
attestable. The signed callback still requires current source permissions and
matches the exact endpoint/body hash, owner, revision and observation.

A registered model driver may submit only `held_out_evaluation` through the
canonical `verify` operation. It must create a new model context per factory
call and respect the supplied budgets; it is trusted server code, never a
caller-selected adapter. Scripted drivers are explicitly labelled
`scripted_contract_validation`: their observations are retained for contract
acceptance but are never submitted as graduation evidence and the callback
returns no verification hash for them. No real-model or Browserbase
improvement has been established by the included acceptance suite.

Run the headless contract suite on a dedicated migrated child database:

```sh
DATABASE_URL=postgresql://postgres@127.0.0.1:55444/your_exclusive_child \
CHROMIUM_PATH='/path/to/Chrome' \
NODE_OPTIONS=--max-old-space-size=4608 \
pnpm exec turbo run eval:learning-browser --filter=@nessie/api --concurrency=1
```

The suite uses real Chrome, PostgreSQL, RSA JWTs and Fastify injection. It uses
a fixed canonical-client fixture, not a deployed Remember service or model.
Memory, profile and URL-only arms share the same action, context and wall-time
ceilings, while recording actual guidance context size separately. These are
matched contract checks, not a model effectiveness comparison.
The model driver applies the same character-based token estimate used by the
observation (`ceil(length / 4)`) to its complete input and refuses overflow
before inference without truncating guidance.
The grader includes a stale-filter recovery case and non-English record names. Ordinary
CI API tests do not launch this browser suite; absent database configuration
is an error rather than a skipped proof.

The operator doorway for a configured deployment is:

```sh
pnpm --filter @nessie/api learning:evaluate <admitted-evidence-event-id> \
  <revision-id> <bundle-hash> <held-out-cs|held-out-ja|held-out-recovery> <memory|profile|url>
```

The CLI loads original attribution from that immutable evidence event, checks
its Remember cohort and fresh UOA authority, and uses the existing metered
deployment utility-model inference lifecycle. It accepts no identity or
outcome flags. The model sees complete saved instruction units and the live
browser snapshot and chooses each constrained action itself. Configured UOA
signing, an explicit Remember delegation mapping, the canonical service,
model routing and Chrome are prerequisites. This CLI has not been exercised
against a real provider in this change; its adapter invocation contract is
tested without provider credentials.

The model path bounds the entire serialized prompt (including instructions,
live page and history) by the shared 4,000 UTF-8 byte ceiling as a conservative
context-token upper bound, and output by 300 tokens per action. Oversized
complete context becomes unknown instead of silently clipping instructions.
Actual provider usage is metered through the ordinary inference ledger.

Trial run/context IDs identify these isolated evaluations; they do not pretend
to be production `Run` rows. Proofs contain no duplicated human profile or
membership data: source ownership is a hash of original attribution, and
current UOA/source authority is still required when the callback resolves it.
The included contract suite also inserts one explicitly synthetic model-origin
proof solely to test exact attestation matching, then deletes it; that is not
a model or browser effectiveness result.
