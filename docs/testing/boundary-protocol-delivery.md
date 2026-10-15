# Callback, ZIP and Ledger protocol delivery

This bounded N20–N25 tranche starts from third-delivery checkpoint
`a4841bde081e2a04b030d0e38da864191bc2a5ea`, tree
`2b789a27d6e89a9b0c474bb5b9bf47e734c2744d`. It reconciles the previously
reviewed protocol fixes with that base. Source assembly and light lint are
not a runtime pass for this tree; earlier broad audit evidence retains its
original frozen scope.

## Callback producer and consumer

The base already registers the shared JSON parser that retains raw bytes,
honors explicit `config.public` at authentication, and applies global per-IP
limits before buffering a body. No global-auth or identity change is needed.
All four board webhook HEAD/POST variants now explicitly declare public
admission. POST requires the retained raw buffer, decodes valid UTF-8 without
re-serializing JSON, and enqueues that exact text and original signature headers.
Existing delivery-ID/body-hash coalescing and per-token scope remain intact.

The existing worker consumes the same payload and verifies provider signatures,
time windows, deployment/per-source secrets and callback tokens before provider
reads or mutations. Those authentication checks and the early rate buckets are
unchanged. Public callback admission does not authorize provider work.

The API request URL censor and not-found diagnostics use one redactor for board
callback capabilities, device path capabilities, newsletter capability paths,
and token/code/state query values. Method, route shape and nonsecret query
details remain useful. Actual provider callback requests are not rewritten.

Deployment does not erase previously retained logs or rotate exposed provider
callback tokens. Replacement registration/token issuance must use the existing
provider setup flow while retaining source rows, connections and history; no
live token rotation or provider operation was performed in this tranche. Edge
proxy and provider logs are outside this application URL-censor change.

## Bounded ZIP preview

The single text-entry reader is now asynchronous. Stored entries use a bounded
slice; deflated entries stream in 16 KiB chunks and stop at 256 KiB plus one byte
to distinguish truncation. Archive size remains capped at 64 MiB. Neither the
declared expanded length nor compression ratio determines expanded allocation.
Small complete previews must match size and CRC; a truncated prefix does not
claim to verify the unread remainder. Encrypted and unsupported methods are
refused. Normal list metadata, original download bytes, text decoding and missing
entry/directory behavior are retained. The sole route consumer awaits the reader
and keeps its existing read/access/version checks and error response contract.

## Ledger acknowledgement and durable client reports

The private JSON client returns `unknown` and rejects malformed success JSON.
Credential minting retains its existing validator. Dictation requires an object
with a string transcript. Usage requires an object with the exact safe integer
sequence and boolean duplicate/completion fields; a final submitted report needs
an acknowledged final completion. Rejected HTTP statuses, signed private
identity, app-key handling, idempotency keys and dictation timeout are unchanged.

The existing shared usage response schema and typed Admin API already carry the
receipt. All three sender call sites now return it to the durable outbox instead
of discarding it. The outbox removes only the acknowledged session/sequence after
checking completion and its captured current team generation. Invalid or absent
acknowledgements retain the exact saved report; a failed session cannot silently
advance its later reports or block an unrelated call. Report keys are immutable
within the queue and final reports use their own sequence. No visible UI or
unrelated voice handoff/replay/identity behavior changes.

## Focused verification selection

After parent source review and explicit resource allocation, use the standard
exported exclusive migrated `DATABASE_URL`, UTC, CI test encryption ring and
max 5 GiB heap. No schema or migration changes are part of this batch.

```sh
pnpm exec turbo run test:boundary-protocol --filter=@nessie/api --filter=@nessie/admin --filter=@nessie/worker --concurrency=1
```

The task retains normal `^build` and disables test-result caching. API selection
contains only URL diagnostics, real webhook admission/signature/coalescing/rate
checks, bounded ZIP preview/integrity, and controlled Ledger transport cases.
Admin runs only the acknowledgement/outbox and actual voice-client unit files;
the worker runs only the existing webhook-secret/authentication consumer file.
The upstream signing/Ledger responses are synthetic controlled fixtures; these
are not live provider, Ledger billing or production rollout claims. There is no
new UI, browser or native gate in this source tranche.

Webhook database fixtures use unique synthetic scope and retain their failed
jobs/keys for diagnosis; successful cleanup is scoped to their own rows. App and
Prisma shutdown hooks also cover setup failure. Existing failed schemas, earlier
database fixtures, raw logs, branches and owned tunnels remain preserved.

## Scope boundary and self-review

Included producer/consumer paths are the API URL censor/error text; board webhook
route metadata/raw payload; ZIP reader and its one awaited knowledge-file route;
Ledger JSON/credential/usage/dictation helpers; the Admin outbox and all three
typed sender sites. The existing raw parser, global authentication/rate hook,
worker verifier and shared voice response schema supply accepted prerequisites
without source changes. Existing `adm-zip` dependencies remain declared by the
base; no dependency install or lockfile change was performed.

N26/N37 app recovery authority, N54 callback UI/origin behavior, voice tool replay,
model card authorship, document/SSE changes, U3/profile/credential retirement and
unrelated global-auth error mapping are excluded. No unaccepted source dependency
was imported to enable these protocols. No runtime, build, Prisma, database,
server, browser, native, live-provider or UOA operation ran during assembly.
