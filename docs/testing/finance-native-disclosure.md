# Native Finance source admission and retained context

This machine-only adapter enables no agent tool, financial writer, route, customer message or public sharing. It supplies the precise source representation missing from the native access foundation. Product acceptance, canonical migrations and Maxis runtime verification remain with the coordinator.

## One source framework

The existing ConsumedSourceSink implementation now lives in packages/runtime/src/consumed-source-sink.ts. The worker's disclosure-basis.ts re-exports it, preserving existing callers and requested-sharing behavior. There is one implementation and one accumulator, not a Finance authorization store. Version recording/readback takes deep snapshots so a later mutation of a nested Finance reference cannot rewrite an admitted context receipt.

A finance_native admitted version contains an exact source descriptor, its SHA-256, and an attempt-specific admission ID. The context receipt hash covers that metadata through its existing versions array. Exact transitive context dependencies continue through context-source-dependencies.ts. context-source-authority.ts calls the native helper before a retained source can enter another provider request. The existing authorizer still validates receipt integrity and current disclosure reach.

Each descriptor binds selected organization/team, original canonical actor reference and human sponsor, runtime run/agent/tool, the actual destination channel/thread, and native resource/view requirement. These are stable references, never a copied human profile, membership roster or serialized human authority receipt. Only the same process-local canonical business-admission closure can consume the original opaque human authority. The shared adapter also consumes the returned actor's real carried human authority; a callback returning a boolean or fabricated actor is not supported.

The restrictive basis is the original sponsor's existing user scope. It is not a team-wide Finance grant. A real chosen read in that person's live requested turn follows the existing requested-share computation; the resulting plain answer belongs to the room. An unattended read is supported only in the sponsor's structurally private sole-reader destination, resolved by the existing soleReaderOfChannel function and live membership. A shared unattended destination refuses: this tranche does not invent a room-wide Finance permission. External email, file export and other destinations have no receipt variant here.

## Precisely represented sources

- document pins one immutable invoice/credit commercial evidence hash and operation ID in its selected-team ledger. It represents the issued commercial evidence, including the original economic debtor. It makes no current-balance, current CRM association or current customer-profile claim.
- issuer_configuration pins an explicit immutable issuer/version/configuration hash and operation ID. It remains historical when a later configuration is appended. It does not represent whichever configuration is current now.
- ledger_snapshot pins an explicit finite throughSequence and the boundary operation ID. current additionally requires equality with the ledger's current lastSequence at every check. Any subsequent native event retires the observation, including backdated effects. historical permits later events and continues to represent only events known through its original watermark. Sequence zero represents the explicit empty prefix.

The finite ledger descriptor is source lineage, not an assertion that an arbitrary calculated result is financially complete. The owning reader must enforce its documented aggregate/source permissions, component coverage, filters, cutoff and calculation version, and calculate from that pinned prefix. finance_forecast/view is the aggregate requirement; it never authorizes raw invoice, settlement or issuer enumeration. No current snapshot may be silently relabelled historical after it changes. A fresh current read needs a new admission ID and source observation.

Current CRM names/relations/association metadata, file ACLs/bytes, drafts, render artifacts, delivery status and arbitrary operation readbacks are outside these original source variants. The [native agent tools](finance-native-agent-tools.md) extension adds exact committed operation receipts and independently authorised readback; it supplies no arbitrary operation output or effect enablement. They need their own canonical admission and source lineage. Historical commercial content never substitutes for a newly permitted CRM or file read.

## Supported internal sequence

1. The trusted adapter calls prepareFinanceNativeSourceRead(prisma, actualActor, resourceType, selection, { runId }). It uses prepareFinanceNativeAccess and its existing sponsor/native policy, run origin, exact explicit tool and UOA/team guards before resolving source references. A fabricated actor JSON cannot reach the source lookup. No new default grant is seeded.
2. Before reading protected output into a tool result or preview, the worker calls admitNativeFinanceSource({ prisma }, actualActor, context, delivery). It checks the actual context placement, consumes the original canonical access, loads the same source, verifies the actual requesting human message/run or sole-reader destination, and stamps the real branded context.consumedSources. A copied sink, empty placeholder, fabricated requester or serialized receipt cannot establish that proof.
3. The owning reader uses the exact admitted selection. It can call access.recheckDelivery(prismaOrTx, delivery) or withFinanceNativeRead with runtime.sourceDelivery. Recheck runs at success and error delivery. consume alone remains insufficient for agent output. Omitting the receipt preserves disclosure_unrepresentable; ordinary human reads retain their existing behavior.
4. Retained source versions are revalidated by authorizeNativeFinanceSource through the existing context authority hook. It checks current run/team/principal/destination against the exact stored observation and consumes the original access again. It does not create a new grant from stored JSON or from a newer human login.

Any authority, policy, tool/run, destination or source-version failure observed by the adapter permanently retires that attempt. Regranting a policy, renewing a later login or resetting a clock cannot reopen it. The sink and durable receipt retain their old evidence; retirement does not delete or rewrite a financial operation or context archive. Supported recovery is a newly authorized read producing a new observation, under the existing context replacement machinery.

Process restart or another worker does not carry the original process-local access closure. Reopening a serialized source in a new sink therefore refuses until an explicit supported re-read/re-admission supplies new context. This foundation provides no cross-process refresh, retained-card route or automatic context-pruning implementation. The [native agent tools](finance-native-agent-tools.md) extension adds an explicit new-read adapter and a separately authorised human retained-operation service seam; production wiring, actual process-restart proof and a reachable card route remain withheld. Existing source rejection stops protected provider input; it does not claim a completed automatic recovery flow. Native agent tools must remain disabled until their integration proves the required recovery path. Legitimately shared room history remains governed by room access and is not retroactively source-filtered.

## Authored checks, still unexecuted here

The ordinary package globs discover all new tests:

- packages/schemas/src/__tests__/finance-native-source.test.ts: finite watermarks and unsupported CRM/file source shapes.
- packages/runtime/test/finance-native-source-evidence.test.ts: exact selected-scope queries, immutable document/configuration references, moving-current and historical watermarks. Its Prisma fake asserts each full query; it is not PostgreSQL evidence.
- worker/src/run/execute/finance-native-source.test.ts: nested metadata snapshots, receipt hashes, transitive retained dependencies and fail-closed reopening without an original consumed capability.
- api/test/finance-native-disclosure-db.test.ts and its dedicated fixture: actual canonical source admission, original signed UOA fixture/custody, source/sink forgery, team/org/principal/run/tool/destination mismatch, unattended/fabricated requester, immutable historical versus moving current, held success/error after original/policy/generation/expiry withdrawal, and healthy-later-credential refusal. Synthetic append-only issuer evidence remains in the exclusive disposable database; no guarded rows are deleted to clean up the test.

These cases make no user-flow, native-ledger acceptance or legal-issuance claim. No browser/rendering suite was added to CI. The worker performed source syntax transformation, exact unchanged repository ESLint against owned files and whitespace review only on Minis. No package test, Turbo task, install, Prisma generation, database, server, browser, PDF or native build ran here. The coordinator must rebuild worker before runtime use.

## Parent integration wiring

Add these explicit package subpaths, each with types pointing to src and default pointing to dist:

- @nessie/schemas/finance-native-source -> finance-native-source.ts / finance-native-source.js.
- @nessie/runtime/consumed-source-sink -> consumed-source-sink.ts / consumed-source-sink.js.
- @nessie/runtime/finance-native-source -> finance-native-source.ts / finance-native-source.js.

No root barrel export is needed. The evidence resolver is an internal relative runtime module. Add test:finance-native-disclosure selecting the above schema/runtime/worker/API files, and register it in the Finance focused catalog. Include worker context-source-receipt.test.ts, context-source-dependencies.test.ts, disclosure-basis/requested-share regressions and the existing source-provenance/disclosure authority family. Root/package/Turbo/barrel/native-scope files are coordinator-owned and were not edited here.

On reserved Maxis, use the actual Turbo dependency path, an exported exclusive migrated clients_finance DATABASE_URL, TZ=UTC and the hosted test encryption ring. Confirm every DB case executes rather than skips. Resolve the actual native build-input scope for shared runtime changes; no native skip or build is claimed by this worker. Before any tool is enabled, wire only the real authenticated native reader, map structural source errors in that transport, prove source-tagged provider/context retirement and fresh-read recovery through the real supported interface, and verify retained-card reopening separately. Update the earlier native-access guide's blanket source-unavailable wording to point to this conditional seam. Central acceptance remains unchanged.

## Self-review

Business authorization is still the canonical native access service. The shared module records and reconsumes its attempt; it supplies no independent policy evaluator, identity directory, service-account substitute, ready flag or signature-as-grant. Current snapshots cannot outlive a changed ledger generation. Immutable commercial evidence is not relabelled current, and historical access remains conditional on current canonical policy and original authority. Plain requested shares preserve the existing room-history rule. The main remaining limitations are explicit: no enabled tool, no cross-process retained-capability reopening, no automatic pruning/recovery proof, and no actual package/DB execution yet.

## Actual reader selector binding

Consumed sources are now compared with the actual strict reader selector, including ledger,
issuer identity/version, document identity or operation key/action/access. UUID spelling is
normalized for selector identity; exact mutation commitments retain their original text.
Issuer latest/omitted-version reads cannot reuse an admitted immutable version. A source for
one document or operation cannot release another. Generic association, aggregate, series and
financial readers refuse agent output until they have a genuine output source variant.

The agent adapter uses getCommercialDocument, which reuses canonical loading but returns only
immutable commercial evidence. Current association, financial coverage and balances do not
leave that service through a document receipt. Human display readers retain independent
current policy admission. The source closure still rechecks before and after reads and output.

Authored actual-fixture regressions cover admitted v1 versus v2/latest/another ledger and
retained old-version readback. Execution remains part of the Maxis integrated gates.
