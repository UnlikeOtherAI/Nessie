# Site-agent procedure privacy

An installation's product procedures describe how to use its website. They
are reusable product guidance, owned by that installation's publication
authority. They are not personal or team memories and do not create a second
Remember thought store. A customer account's facts never belong in them.

`reviewSiteAgentProcedure` in
`api/src/services/site-agent-procedure-review.ts` is the privacy admission
boundary. The installation service owns the teaching permission, current-page
lease, publication transaction and approved-only reads.

## Admission

The server supplies the candidate, an active page epoch, a trusted route
template, tool names and bounded ephemeral evidence: the current page's title,
visible text, tool names/descriptions and the indexed current-page capability
schemas. Tool names alone cannot establish
that a proposed button or action was observed. The original snapshot must
match the content-free observation lease's digest before this evidence is used;
the review service refuses missing evidence. The route template comes from
the product's route registry, not a model or a concrete record URL. Syntax
checks reject origins, queries, fragments and traversal; these checks do not
claim to recognize whether a route contains private information.

The caller must verify the observation belongs to the current human session,
selected team and installation before review, then verify the same live epoch
again inside the publication transaction. Navigation, team changes, session
changes and observation expiry invalidate publication. A successful privacy
review never grants teaching permission or revives an expired page lease.
The observation and submitted page must also agree on their capability
fingerprint. An unavailable or incomplete index refuses publication. Approved
guidance is recalled only for the same route and complete capability version;
changed definitions require a fresh observation and reviewed publication.
The observation digest binds both the page and the exact role-preserved messages
and last tool result sent to that model request. Save carries an immutable copy
of that context. Jev and the separate anonymizer receive it as private grounding,
including semantic reader output and human-provided values absent from DOM text.
It is never persisted. Non-JSON, overdeep or oversized context is refused before
admission; complete review evidence is never shortened to obtain approval.

Every procedure follows this sequence:

1. Jev reviews the complete procedure and its route template as untrusted
   data, with only the current page as evidence. The model state separates
   `publicationTarget: {routeTemplate, text}` from `groundingContext`, which
   retains the complete private page evidence and lease metadata. Only the
   target would be published. Private facts, lease identifiers or hostile text
   appearing solely in the context are not themselves a reason to classify
   the target as private or unsafe. They still expose copied/encoded facts,
   custom labels and unsupported steps in the target. Generic control names can
   still identify a customer's custom configuration. Safe requires a valid
   complete probability distribution and at least 0.99 probability for safe.
2. A private, uncertain or insufficiently confident answer permits one
   separate generative anonymization call. It removes account-specific facts
   from the target and keeps only generic procedures grounded in the observed
   page. The anonymizer receives the same explicit target/context state; the
   route is fixed and the full context remains private. Jev
   cannot generate this rewrite.
3. Jev reviews the complete rewrite and route template again. A second
   private, uncertain or insufficiently confident answer refuses publication.
   There is no rewrite loop and no fallback to the original candidate.

Unsafe instructions are refused. Missing or malformed answers, unavailable
providers, timeouts, incomplete generative responses, unchanged rewrites,
invalid JSON and oversized content are refused. Evidence is never truncated
to make a candidate pass. A late model response cannot authorize a save.

Each review and anonymization call carries the same server-captured inference
attribution for the authorized selected team. Procedure review does not select
a different billing account. Input and attribution are captured before the
first await so later caller mutation cannot change the reviewed content or
the account charged by a subsequent call.
Each Jev review and the separate anonymizer use ordinary metered Ledger inference.
Refusing publication does not make completed inference free. UOA resolves the
responsible team or organisation billing account; Nessie preserves the actual
caller rather than impersonating an owner or choosing a payer locally.

## Persistence and diagnostics

The review service has no database, queue, transcript or logger dependency.
Its successful result contains only the approved route template and text,
plus whether anonymization occurred. Its refusals contain a finite reason
code, never the candidate, page content, removed details, reviewer prose or
provider error. The publication service persists only the successful
`procedure` and its capability fingerprint after its final authority and lease
check. Capability definitions, schemas, scope references and private control
labels remain ephemeral; the fingerprint does not turn them into shared memory.

An optional typed observer emits content-free `initial`, `anonymization` and
`final` operational outcomes. The HTTP adapter records these as structured
`site_agent.procedure_review` events with the authoritative request ID. Valid
formal decisions distinguish safe, private, unsafe, uncertain and
`safe_below_threshold`; they retain only booleans for whether safe reaches 0.99
and whether the selected choice is a maximum-probability option. Neither
probabilities nor raw answers, candidate/page text, removed facts or provider
errors enter the event. Anonymization records completion or a finite failure
category. Observer failures cannot authorize or prevent publication. No new
database record, response field or UI behavior is introduced.

Raw candidates and page evidence remain ephemeral. Do not add them to generic
chat consolidation, audit payloads, request logs, learning queues or inference
body-evidence capture. Normal token metering may record content-free usage and
body hashes. An approved procedure is guidance about a product, not authority
to bypass the current person's access, current-page boundary or tool policy.

## Focused verification

`api/test/site-agent-procedure-review.test.ts` exercises the real admission
service with injected `DecisionModelClient` and `ModelClient.chatResult`
implementations. It covers ordering, selected-team metering, complete evidence,
Czech and Japanese private names, slang, opaque identifiers, injected reviewer
instructions, unsafe rewrites, malformed distributions, incomplete or invalid
rewrites, oversized multibyte state, unavailable providers, bounded waits and
mutation during review. The backend's publication tests must separately prove
teacher authority, snapshot-digest integrity, session/team isolation, final epoch fencing and approved-only
persistence and recall.

`api/test/site-agent-procedure-wire.test.ts` composes this service with the real
Ledger decision client and an injected HTTP transport. It exercises the formal
`typesafe-ai/jev` evaluation request, normalized provider response, delegation-header
callback invocation, attribution/header propagation and usage sink. The callback
returns a synthetic header; this test does not prove cryptographic signing.
A known-generic form procedure is kept separate from full private
context; copied private labels require a separate rewrite and fresh review of
the rewritten target against the unchanged context. Tests retain the 0.99
boundary and refuse unsafe targets, doubtful re-reviews and malformed provider
distributions. The HTTP answers are scripted; these tests establish protocol
composition, not real-model privacy accuracy.
Phase tests preserve the distinction between an initial low-safe verdict and
the final classification of its changed rewrite. The real Fastify publication
case checks the request-correlated closed log and unchanged response DTO.

Run the focused API site-agent gate through Turbo with `DATABASE_URL` exported,
as required by [the testing standard](../standards/testing.md). Scripted Jev
answers prove that code enforces the decisions and fails closed. They do not
measure the live model's privacy accuracy; live teaching evaluation must
include private custom labels and names without email addresses or digit runs.
A probabilistic reviewer can still make a false-safe decision. Retain that
limitation when reporting the evaluation.

A live `privacy_not_cleared` refusal means a completed rewrite still received
a private, uncertain or below-threshold final verdict. It does not establish
a transport failure or prove the original proposal was private. The final review
judges different text: an unchanged rewrite is refused before that review. Read
the initial and final phase events separately rather than treating them as two
votes on the same candidate. The threshold uses `probabilities.safe`, not a
separate provider confidence field; choice consistency is diagnostic only and
does not change the existing guard. Use a fresh observation
and an explicit known-generic candidate grounded in the visible controls to
distinguish publication-target/context confusion from a genuinely private
proposal; never lower the threshold to obtain a saved result.
