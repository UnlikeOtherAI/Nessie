# Shared public web gathering

Deep Agent owns public-page acquisition, conservative HTML-to-text extraction
and source-result semantics. `createAgent()` includes `web_gather` automatically;
`web: false` removes that default. Search requires a configured host adapter.
Nessie retains its own runner and uses the shared reader through its existing
`web_fetch` operation. Ledger remains the search provider and billing boundary.

Nessie's machine-only doorway is `capability_use` with `capabilityId: "web"`
and `groupId: "gathering"`. The model receives only the admitted `web_search`
and `web_fetch` methods, chooses sources and useful links, and returns a sourced
answer. `http_fetch` belongs to the separate `http` group. Existing operation
IDs, policy checks and temporary selections still govern dispatch. A group is
absent when its operations are absent. There is no new UI or tool grant.

The shared library's disable option applies to `createAgent` consumers. Nessie's
existing organization and tool-admission controls remain authoritative; this
change does not introduce a separate PA override or migrate Nessie's runner.

## Retrieval and evidence

Nessie supplies its existing DNS-pinned, pooled `safeFetch` transport. The
shared reader checks status and textual content type, extracts HTML locally,
resolves source links against the final URL and returns requested/final URLs,
status, content type, fetch time and the SHA-256 hash of the cleaned text.
It does not render JavaScript, open signed-in sessions or invoke a model.

HTML cleanup preserves tables, code, Unicode, short facts, article headers,
caveats and citations. Navigation and structurally hidden elements are removed.
Conservative cleanup can retain generic footer text; deleting a study's caveat
or citation is worse than that residual noise. Every read has a 15-second
deadline and a 512,000-byte response cap. HTTP failures and binary responses
fail explicitly. `responseTruncated` means the response body is incomplete;
`previewTruncated` means available evidence exceeds the presentation allowance.

Long results use the existing retained tool-output mechanism, with no second
Nessie cache. The model receives `[Retained evidence: id]` and can call
`context_view({ action: "evidence", evidenceId: id, offset, limit })`, following
`nextOffset`. Ranges address its JSON envelope, not just the cleaned text.
Readback does not refetch the page and retains existing source authorization.

The model decides relevance and whether more sources are needed. Capability
worker budgets are advisory; this is deliberate multi-page research, not an
exhaustive or hard-bounded site crawler. There is no automatic browser escalation.
The optional crawler catalog requires installation, approval and grants; a
tested target-page, redirect and browser-subrequest egress contract is still
needed before it can become a default backend.

## Verification and cost

Run `pnpm exec turbo run test:web-gathering --filter=@nessie/worker
--concurrency=1` with `DATABASE_URL` exported. This focused unit gate checks
adapter previews and original retention, exact group discovery, removal of
unselected operations, worker isolation and routing while preserving DeepWater
consent, private-conversation refusal and launch-turn suppression. Persona
inventories follow returned group doorways. Separate multilingual HTTP and DeepWater run-record update fixtures cover
current discovery while keeping frozen campaign banks unchanged. It does not
open a database or claim production-agent choice quality. Rebuild the worker
after changes to this code.

A separate fresh local Qwen model run followed a primary-source link and
reported its caveat. A Czech run retrieved a later fact from retained evidence
without refetching. Both used controlled source transport; they do not establish
production research quality or comparative provider cost.

The lightweight extractor prototype retained every checked fact across ten
controlled pages, including article metadata, short pages and citation links.
The earlier aggressive native cleanup lost a caveat and citation; it was
rejected. The [Python comparison](research-crawler-evaluation.md) measures
different crawler configurations and is not a comparison against this reader.

The default Deep Agent descriptor was approximately 152 tokens,
or 164 with search, using characters divided by four.
Nessie adds no top-level tool descriptor: its main research routing shrinks from
about 160 to 42 tokens, while the gathering worker guide grows from about 87 to
215. These are context estimates, not measured provider billing. A capability
worker adds an inference boundary; no total cost or latency saving is claimed.
