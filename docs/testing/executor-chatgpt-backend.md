# Executor ChatGPT wire verification

The executor's `createChatgptBackend` consumes an exact paired-owner
`ChatgptAuthProvider`. It accepts no server credential, vendor client id or
model-supplied endpoint. Inference credential acquisition requires the signed
attempt; discovery acquisition is owner-local metadata only. Production runtime
composition remains local-only until source-aware server resource admission and
the verified authentication consumer are integrated. The existing Desktop Ollama
runtime is unchanged.

## Provider contract

The implementation follows the official [SIWC models and inference contract](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference)
and [preview limitations](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations),
checked on 2026-10-13. Discovery reads `models[]`, keeps `visibility: list` in
provider order, publishes `display_name`, and sends the exact `slug` to
`https://api.openai.com/v1/responses`. Stable published names include the opaque
profile id; generation and consent participate in the model digest. Names are
never truncated. Unknown-capacity slugs remain unavailable.

Only exact `gpt-6.1-sol` has verified capacity metadata here: the official
[model page](https://developers.openai.com/api/docs/models/gpt-6.1-sol) states
1,050,000 context and 128,000 output tokens. These are provider facts, separate
from application input budgets and hard output caps. A required cap below the
natural maximum fails before inference credential resolution. The wire never
sends `max_output_tokens`, temperature, top-p or previous-response ids.

Responses uses array input, `store: false`, `stream: true`, instructions and
developer items, and the documented namespace function-tool shape. Full SHA-256
function identities fit the 64-character wire bound and map back to the original
Nessie tool names. The shared exported Responses history mapper retains Grok's
flat-tool wire behavior and supports the existing text/image schema.

SSE decoding bounds each event, the whole stream, accumulated output/reasoning and
tool arguments. Chunk boundaries, Unicode and CRLF are independent of JSON
frames. Only `response.completed` with matching model/response/tool identities
and valid token usage yields a terminal receipt. Refusals can complete with actual
usage. EOF, cancellation, malformed frames and post-admission errors remain
unknown outcomes. The backend issues one request and never replays, changes
account/model or falls back to Ledger. Durable attempt no-replay and unknown
liability still require their server/transport consumers before activation.

## Focused invocation

Export the dedicated migrated `DATABASE_URL` as required by the testing standard,
then run:

```sh
pnpm exec turbo run test:chatgpt-backend --filter=@nessie/executor --filter=@nessie/runtime --concurrency=2
```

This fixture gate covers model visibility/capacity/source, uncapped requests,
hard-cap refusal, tool replay and fragmented arguments, byte-split Unicode,
multiline SSE, bounded decoding, cancellation, refusals, invalid usage, missing
terminal events, changed identities, revocation and independent discovery failure.
It makes no live OpenAI call and does not prove OAuth activation, account
eligibility, live Responses compatibility or server private admission. Those
remain prerequisites for an authenticated private-run smoke before product
activation. Portable compilation and tests run on Maxis under the repository
resource policy.
