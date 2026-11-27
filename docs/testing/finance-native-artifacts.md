# Frozen native Finance artifacts and protected delivery

Open a prepared invoice or credit in Finance to render a private PDF or printable HTML. Each format has a stable receipt tied to the document, version and SHA-256 digest. Downloads use the person's current Finance, CRM and original-source access, including while a response is streaming.

The numbered preparation supplies the frozen content and its first client association. The database retains the exact rendered bytes alongside the FileService original and records their matching digest. Generic attachment download and relinking are disabled for Finance outputs. See [legal evidence and retention](finance-native-legal.md) for issuance and recovery.

## Exact service seams

Import from api/src/services/finance-native-artifacts/index.ts.

| Export | Contract |
| --- | --- |
| createFinanceNativeArtifactService({ prisma, fileService, clients? }) | Uses the existing process FileService and optional canonical Finance client resolver for CRM-derived source fields. Missing required CRM resolution refuses; it never substitutes current names. |
| service.prepare(actor, input, runtime?) | Strict input: ledgerId, documentId, kind (invoice or credit), explicit locale (en-GB or cs-CZ), format (pdf or html). Returns a frozen-format receipt. Uses current independent Finance view authority; it creates no financial effect or new issue operation. |
| service.open(actor, input, headers?, runtime?) | Strict input: ledgerId, documentId, artifactId, kind, format and disposition (download or preview; default download). headers has range and ifRange only. Returns statusCode, protected headers, guarded stream, receipt and customerAvailability: not_asserted. |
| sendFinanceNativeArtifact(service, reply, actor, input, headers?, runtime?) | Sends the authenticated stream through Fastify. Owner 14 supplies its real selected-team actor and error mapping. It never redirects to storage or mints a public/signed URL. |
| persistFinanceNativeArtifactSources(db, context, documentId, files) | Trusted writer-only helper. Call after document and legal evidence insertion, before the closing native event, within the existing executeFinanceNativeMutation transaction. No caller source facts or authority boolean. |

FinanceNativeArtifactPrepareSchema, FinanceNativeArtifactReadSchema, FinanceNativeArtifactReceiptSchema, FinanceNativeArtifactError and corresponding input/service types are exported. Structural artifact codes are invalid_request, not_found, source_unavailable, input_collision, render_failed, storage_unavailable, integrity_failed and range_not_satisfiable. Current native authority errors retain their existing structural type. Provider/database details are withheld.

Suggested owner-14 subroutes beneath /api/finance/native are POST /invoices/:documentId/artifacts and /credits/:documentId/artifacts for prepare; GET /invoices/:documentId/artifacts/:artifactId/pdf (or html), and the credit equivalent, for bytes. Transport supplies kind from the route and preserves the exact server receipt. It must use its existing authenticated team admission, CSRF/origin rules, strict DTOs and structural error mapping, including 416 for an admitted invalid range. No registration is performed in this worker.

## Frozen bytes and recovery

FinanceNativeArtifact freezes the exact original event-prefix document and full legal-source input, original source-file pins, locale, document version (currently 1), template version and canonical SHA-256 inputHash. Later association remaps cannot change it. Each artifact/format has at most one FinanceNativeArtifactOutput containing its FileService attachment reference, exact byte SHA-256/length and PDF page count.

Files are stored only through FileService.store, with team attribution, quota/accounting and computeDigest. Its onStored transaction checks the actual stored digest/length, locks the artifact, consumes the original current native authority and inserts output plus a successful render event atomically. The attachment has no uploader or independently readable message/KB/public holder. A competing store rolls back its FileService metadata/accounting and discards its duplicate objects; both callers recover the accepted output receipt.

FinanceNativeArtifactRenderEvent preserves failed attempts and successful recovery. Rendering/storage failure leaves issuance, number and original input intact. Retry loads the stored input, not today's draft, issuer or source selection. An accepted file survives a lost store response, denied success delivery, output read failure or later permission loss. Existing output is returned without invoking the renderer. A retired unsupported missing format refuses; historical bytes are never silently regenerated with current labels.

A database outage can prevent a new failure event from being recorded. That request returns structural storage_unavailable after protected authority recheck; it does not declare non-acceptance. Reconcile the same artifact/format. No failed or stuck record is cancelled, deleted or hand-edited.

## Original file/source authority

A draft's file IDs alone do not establish their original holders. New document writers must call persistFinanceNativeArtifactSources in their existing transaction. It captures the original canonical attachment holder, storage key and byte length under the common attachment-ownership lock. The SQL candidate admits these rows only in the original native writer transaction and before its event. Credits inherit every original source pin they reuse. Missing original pins refuse, including pre-existing file-backed documents without a safe retained source record. There is no current-holder compatibility fallback.

The current helper supports a direct human original when files are involved. Delegated file-backed output remains refused until the existing canonical file predicate supports the original delegated human carrier. No human is constructed from a UUID or an agent sponsor field.

Every prepare, reopen, preview and range request rechecks current Finance authority and the original files through requireFinanceDraftFile/canAccessAttachment. Stored holder/storage identity must still match; ticket removal, deleted/private/foreign holder and permission loss refuse. CRM-derived fields require current canonical resolution of their original reference; historical text is not replaced. Entered historical commercial text has no new ambient CRM prerequisite. Missing source/retained pin evidence remains missing.

open verifies the entire bounded stored object hash and length before releasing any prefix. Single byte ranges, open-ended and suffix ranges are supported; malformed/multiple/unsatisfiable ranges refuse. If-Range with a changed validator returns the complete admitted object. Streams retain the original opaque authority and recheck Finance/source delivery before every 1 MiB chunk. These checks do not claim the unresolved policy serialization fence is solved; owner 16 owns it.

Responses use named RFC 5987 downloads, no-store/private caching, a strong hash ETag, nosniff, no-referrer and sandboxed same-origin previews. There are no public URLs, customer sends, delivery assertions or automatic HTML-for-PDF substitutions.

## Parent integration required

Only added model blocks were edited in api/prisma/schema.prisma. Parent must add these backrelations to the existing models:

- FinanceNativeDocument.artifacts: FinanceNativeArtifact[]
- FinanceNativeDocument.artifactSourceFiles: FinanceNativeArtifactSourceFile[]
- Attachment.financeNativeArtifactOutput: FinanceNativeArtifactOutput?
- Attachment.financeNativeArtifactSourceFiles: FinanceNativeArtifactSourceFile[]

The unapplied candidate is docs/plans/2026-11-07-clients-finance/migration-candidates/20261108-native-artifacts.sql. Parent owns canonical migration installation after combined PostgreSQL verification. Candidate guards make input/output/source/event rows immutable, bind frozen inputs to original document/evidence/source rows, prevent original output attachment relinking/byte-metadata changes, and require complete source pins for newly inserted documents. Conservative retained foreign keys expose no erasure/hold-release shortcut.

Parent must wire the original-source helper into invoice and credit apply paths; supply service/transport/UI doorways; register focused package/Turbo/catalog tasks; and explicitly deny native artifact outputs in generic canAccessAttachment/isRelinkableAttachment/publication paths before any uploader/asset fallback. Those cross-package files are outside this worker's ownership. Dedicated output routes own native ACL; generic routes must not create an alternate authority. No native artifact agent source-receipt variant is invented here; unsupported agent delivery stays refused by the canonical native access helper.

The native kernel, legal responsibility/availability/retention admission, serialization fence, candidate verification and UI/API integration still gate enablement. No Xero connection is required.

## Authored evaluations and unexecuted checks

api/test/finance-native-artifacts.test.ts authors exact ranges/header safety, full-byte tamper refusal, real FileService/isolated PostgreSQL frozen HTML/preview/ranges, original-file withdrawal, permission loss after open, foreign scope, render/storage failure history, lost accepted response, immutable output and overlapping one-format storage. Its fixture captures original file pins through the real kernel seam. It retains its database and external file fixture history; it does not bypass retention guards for cleanup.

api/test/finance-native-render-source.test.ts covers mandatory full source/typed issuer particulars, GB/CZ invoices and corrections, correction event dates, source/evidence tampering and unsupported template refusal. Existing lower-level renderer cases retain Unicode, hostile markup, exact money, pagination and PDF structure checks.

These suites, all DB behavior, actual PDF/HTML generation and visual inspection are **UNEXECUTED here**. Parent should register test:finance-native-artifacts for the API and Turbo/catalog, invoking the one artifact test file through the normal dependency graph with DATABASE_URL exported. Renderer cases remain in test:finance-native-render. UI/browser/PDF visual journeys stay local-only and never become CI browser suites.

On Minis, only TypeScript syntax diagnostics, exact repository ESLint using installed dependency tools, diff/ownership checks and isolated source QA are allowed. No install, build, Turbo, generation, database, server, browser, native or SSH workload ran in this worker. The base is 37660de36560fa645cba1f03c2a42e2455a7389d; all runtime acceptance remains parent-owned.

## K01 parent core-candidate binding and preparation/finalization

The narrowly authorized core rendering.ts check now rejects separately corrupted credit description, quantity, tax input or accepted calculation. The renderer derives displayed correction content and issuer facts from the sealed original. Changing a row cannot change its legal evidence; corrupted rows are refused, never resealed.

Parent must add the matching predicates to the credit branch of finance_native_core_evidence_guard in a new verified parent candidate revision. Existing variable names there are d, issue, input, result and original:

~~~sql
OR d.economic_debtor IS DISTINCT FROM issue->'draft'->'billTo'->'reference'
OR d.issuer_id::text IS DISTINCT FROM issue->'issuer'->'reference'->>'issuerId'
OR d.calculation IS DISTINCT FROM (issue->'calculation' || jsonb_build_object(
  'lines',result->'lines','netAmount',result->'netAmount',
  'taxAmount',result->'taxAmount','grossAmount',result->'grossAmount'))
OR jsonb_array_length(d.content->'lines') IS DISTINCT FROM jsonb_array_length(result->'lineParticulars')
OR EXISTS (
  SELECT 1 FROM jsonb_array_elements(d.content->'lines') line
  LEFT JOIN LATERAL (
    SELECT value FROM jsonb_array_elements(issue->'draft'->'lines')
    WHERE value->>'lineId'=line->>'lineId'
  ) orig ON true
  LEFT JOIN LATERAL (
    SELECT value FROM jsonb_array_elements(result->'lineParticulars')
    WHERE value->>'lineId'=line->>'lineId'
  ) accepted ON true
  WHERE orig.value IS NULL OR accepted.value IS NULL
    OR line->'description'->>'value' IS DISTINCT FROM accepted.value->>'description'
    OR accepted.value->>'description' IS DISTINCT FROM orig.value->'description'->>'value'
    OR (line->'quantity'->>'value')::numeric IS DISTINCT FROM (accepted.value->>'quantity')::numeric
    OR (accepted.value->>'quantity')::numeric IS DISTINCT FROM (orig.value->'quantity'->>'value')::numeric
    OR line->'tax'->'value' IS DISTINCT FROM orig.value->'tax'->'value'
)
~~~

Also enforce unique line IDs and exact equality between accepted calculation line IDs, lineParticulars IDs and stored content line IDs; duplicates must not hide a missing mapping. The core's parsed document already requires unique calculation/content lines. SQL must not assume the application parser was called. No shared core candidate or canonical migration was changed by this worker.

Artifact preparation currently uses a committed original native document plus its legal evidence and event prefix. That is durable commercial preparation, not customer issue. It intentionally requires no availability event, otherwise the first PDF would depend on evidence of delivery of a PDF that does not exist yet. Owner 07's recorded-effort/finalization workflow must consume these exact frozen hashes and immutable document/version/evidence identity. If an earlier owner-07 preparation entity is used, the parent must reconcile it with this immutable source before enabling that path; neither another issue operation nor an invented artifact hash closes that dependency. Parent coordination is required, and issuer download remains not_asserted.

## Observed bounded source QA

On Minis/Windows with Node v24.17.0, TypeScript 5.9.3 and ESLint 10.2.0, syntax diagnostics passed for all 19 owned TypeScript files; the exact repository ESLint configuration passed without errors or warnings. Only the config import paths were adapted to existing installed dependency tools; no application dist or dependency graph was used or built. git diff --check passed.

An ignored isolated harness exercised the actual byte/range source with only its structural error import stubbed: four valid ranges, eight range refusals (including a trailing newline), named-header safety, exact-byte reading and same-size tamper refusal passed. This is source QA, not the authored package, renderer, authority or database suites. Those remain unexecuted.

## Parent K01 candidate integration

The parent integration candidate now replaces the complete core evidence guard with the
additional credit debtor/issuer/calculation/particular checks above, explicit unique line-ID
checks and equal accepted/stored line populations. The original core candidate is preserved
byte-for-byte. Newly authored SQL regressions intercept a synthetic credit writer before its
document insert and separately substitute description, quantity, tax, calculation or duplicate
lines while preserving the sealed evidence. They require actual database refusal and rollback
of the attempted document, receipt and numbering increment. These are authored cases, not
executed database or legal-issuance evidence. The candidate remains unapplied and unaccepted.

Maxis probe 16 rejected the original artifact candidate at position 898 (42601).
Its first function had single-dollar delimiters. The parent artifacts-r2 candidate
restores that matching dollar-quote pair only and must replace the original in the
verified installation order. The original file and failed database are preserved.
The revised candidate is unapplied and unaccepted pending a new actual probe.

Maxis probe 17 reached artifacts-r2 and rejected its unparenthesized MIME CASE
comparison at position 11385 (42601). The separate artifacts-r3 candidate retains
the quote repair and adds only those parentheses. Use r3 instead of both earlier
artifact files for the next verified installation probe. Both earlier files and
failed databases remain preserved. Maxis run 19 executed r3 in the isolated test
installation and verified no additional Prisma drift. This establishes SQL/schema
shape only; protected artifact, custody, retention and real PDF flows remain pending.
