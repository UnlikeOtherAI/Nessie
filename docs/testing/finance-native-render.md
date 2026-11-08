# Native Finance invoice and credit rendering

The renderer at api/src/services/finance-native-render/index.ts produces real PDF bytes and a standalone printable HTML document from immutable accepted Finance evidence. It has no database, route, CRM/UOA lookup, connector, issuance, numbering, delivery or payment effect. The parent integrates it into the native document download capability; this module alone completes no central acceptance case.

The owning product surface is the native Finance document detail, reached from Finance inventory and the client's Finance section. The parent owns that doorway, the persisted snapshot adapter, current actor receipts, FileService storage/ACL and authenticated byte/range requests in the same integrated change. No new HTTP registration or UI is included here.

## Functions and input

Import renderFinanceNativeDocument and renderFinanceNativePrintable from the module index.

| Function | Result |
| --- | --- |
| renderFinanceNativeDocument(input) | Promise of FinanceNativeRenderedDocument with PDF and printable HTML bytes |
| renderFinanceNativePrintable(input) | Synchronous result with the same document identity, input hash and printable bytes, without PDF |

FinanceNativeRenderInputSchema is a strict server-side composition of existing contracts. It is not a new invoice model or a writable store. Load the original immutable evidence, never the current draft, issuer configuration, CRM profile or a refreshed preview.

| Input | Contract |
| --- | --- |
| renderVersion | Exactly finance-native-document-v1 |
| locale | en-GB or cs-CZ; controls neutral labels and calendar-date formatting only |
| document | documentId UUID, positive documentVersion, kind invoice or credit_note, assigned number, explicit issueDate and supplyDate, explicit taxPointDate or null |
| content | Existing FinanceDraftContent, frozen at acceptance; includes accepted commercial parties, descriptions, quantities/prices, tax inputs, terms and optional due date |
| accepted | Existing FinanceDraftPreviewSchema / FinanceInvoiceCalculation; exact accepted rounded lines, components, totals, currency, precision and calculation/catalogue versions |
| issuer | Existing FinanceIssuerConfiguration, including its exact FinanceIssuerReference and accepted ruleset reference |
| acceptedText | Explicit title or null, and an array of accepted document statements; the issuer/rules service supplies any country-specific classification or legal wording |
| correction | Null for an invoice; required for a credit note, as described below |

The renderer requires issuer and bill-to legal names and postal addresses, a configured issuer ruleset reference, at least one line and matching content/calculation currency. If content.issueDate is present it must match the assigned issue date. The parent establishes jurisdiction, source permissions, retention, classification, supported dates and actual admission to issue. A configured ruleset reference here proves none of those decisions.

For a credit, correction contains reason, original and lines. original combines documentId, documentVersion, assigned number, issueDate, the original FinanceIssuerReference and its immutable accepted calculation. lines maps every accepted creditLineId to one originalLineId. No current association or commercial-party lookup fills missing evidence. The original issuer must have the same stable issuer/team/organisation; configuration versions may differ.

Every original and credit line/component has a unique identity. The mapping covers all credited lines, cannot repeat an original line, and must reference existing accepted original lines. A credit's net, gross and each named tax component cannot exceed that original line's corresponding amount. Original and credit currency and accepted calculation/catalogue versions must agree. The output shows original and credited net/tax components separately.

These are snapshot consistency checks. Cumulative prior-credit capacity, debtor/ledger compatibility, correction policy and transaction races remain the ledger writer's responsibility. The renderer does not recalculate a partial credit from current rates or claim remaining credit capacity.

## Output and stable commitments

FinanceNativeRenderedDocument contains renderVersion, inputHash, documentId, documentVersion, printable and pdf. Each byte result contains Buffer bytes, contentType and a lowercase SHA-256 sha256 of those exact bytes. pdf also contains pageCount. MIME types are application/pdf and text/html; charset=utf-8. Filename, ACL, storage key and receipt actor belong to the caller.

inputHash is SHA-256 of UTF-8 finance-native-document-v1, a newline and canonicalExecutorJson of the parsed JSON input. Optional undefined properties are omitted; existing issuer-schema text normalisation occurs before hashing. Object key order is immaterial; array order is significant. The commitment includes the accepted source references and scope even though those references are not printed. It is neither a permission nor a public lookup token.

PDF creation/modification dates use the supplied issue date at UTC midnight. There is no wall-clock timestamp, random receipt identity or actor profile in the output. Repeated source-level rendering with the pinned libraries/fonts produced identical bytes. Persist the exact accepted bytes and their hashes with the receipt. Key a render attempt by the immutable document identity/version, renderVersion, inputHash and output format; protect the final receipt with the ledger's existing idempotency/concurrency mechanism.

Changing templates, labels, layout, financial display semantics, dependencies or font bytes requires a new renderVersion when it changes historical output. Preserve the old receipt and bytes. Never silently regenerate a historical download with today's draft or issuer and call it the old render.

Amounts remain fixed-scale decimal strings followed by their supplied currency code. The renderer checks sums with bigint; it never derives prices, taxes or discounts using floating point. Unit-price/quantity input intent remains separate from accepted rounded net/tax/gross. Dates display as DD/MM/YYYY or DD. MM. YYYY without timezone conversion. No due date, tax point, legal text, tax classification, bank details or payment link is invented.

## PDF infrastructure and resources

This reuses the repository's pdf-lib PDF infrastructure. No second generic document renderer, HTML-to-browser service, browser binary, remote font or external asset loader is introduced.

The parent pins these API dependencies and owns package/lockfile changes:

| Dependency | Version | Purpose |
| --- | --- | --- |
| pdf-lib | 1.17.1 | Existing repo PDF library, now a direct API dependency for PDF creation |
| @pdf-lib/fontkit | 1.1.1 | Unicode font embedding/subsetting for pdf-lib |
| @fontsource/noto-sans | 5.2.10 | Packaged Noto Sans regular Latin and Latin Extended WOFF assets, including Czech |

The loader resolves only these fixed local package resources, verifies their SHA-256 and embeds subsets:

| Resource under @fontsource/noto-sans/files | SHA-256 |
| --- | --- |
| noto-sans-latin-400-normal.woff | 18e2e5b23a9bc5e8e636d6c7984b8ac6635aefc1c497ed1c5012f3c637761b91 |
| noto-sans-latin-ext-400-normal.woff | 7d1342e0aff3b553fd479b7375d5d16b1c029b0ccb1f0d6077fd012ee895506a |

Include the package's OFL licence with normal dependency distribution. Other scripts/glyphs that these fonts do not cover fail explicitly. There is no substitution that silently drops or replaces characters.

PDF uses A4 pages, measured word/token wrapping, repeatable table headers, bounded row continuation and page counts. Print HTML uses system fonts, A4 print CSS and table-header repetition. The two representations carry the same accepted facts; their page breaks need not match. PDF metadata is fixed to the renderer/library names and issue date. Commercial names/contact evidence appear only in the actual document body, never as PDF author, subject, keywords or HTML title. UOA actor profiles, credentials, CRM locators and attachment/source metadata are not printed.

## Untrusted content and limits

Every commercial value enters PDF through text drawing, with no URI actions, document attachments, scripts or resource references. HTML escapes ampersands, angle brackets, quotes and apostrophes before interpolation. It creates no links, forms, images, scripts, frames or external styles/fonts. A fixed CSP permits only its hash-bound inline stylesheet; all other resource classes default to none. Referrer policy is no-referrer. The parent should also apply its authenticated download headers and sandbox HTML if displaying it inline.

Remote URL strings remain inert document text. Neither URL strings nor markup can select a font/resource path. Control characters and direction overrides that could disguise amounts fail. Display text uses Unicode NFC so decomposed Czech accents keep their composed glyphs; remaining uncomposed marks refuse instead of printing in the wrong position. CRLF/CR become line breaks and tabs become spaces for display; accepted financial strings themselves must have canonical fixed scale and no surrounding whitespace.

Existing domain limits remain: 1,000 lines, ten tax components per line and bounded text/evidence fields. Rendering additionally limits canonical input to 4 MiB, each output to 16 MiB and PDF pagination to 250 pages. There is no process-global mutable financial state or sticky failed font cache.

## Errors and recovery

FinanceNativeRenderError exposes code and retryable. Its message is the structural code, with no raw commercial input, profile, filesystem path, provider error or credential. Codes are:

| Code | Meaning | retryable |
| --- | --- | --- |
| invalid_input | Existing/composition schema refused input | false |
| unsupported_version | A different explicit render contract was requested | false |
| scope_mismatch | Issuer, bill-to or original issuer scope/identity differs | false |
| inconsistent_snapshot | Accepted identities, dates, currency, precision, totals or correction components disagree | false |
| unsupported_glyph | A printed character is unsafe or absent from the embedded font coverage | false |
| font_unavailable | A fixed local font resource could not be read, verified or embedded | true |
| render_limit_exceeded | Input, output or pagination exceeded the bounded contract | false |
| pdf_failed | Unexpected PDF dependency/serialization failure, with raw details withheld | true |

A failed render cannot undo issuance, recycle its number, mutate evidence, create another obligation or establish that issuance did not happen. The parent records failure on the existing document/render attempt and recovers that same attempt after correcting the environment or supplying an explicitly reviewed supported representation. Use bounded retry/backoff for transient environment failures. Do not create a fresh issue operation to recover a PDF.

Printable output is a distinct explicit format, obtainable without PDF dependencies. Do not relabel HTML as PDF or mark a failed PDF receipt successful because printable output exists. Each reopened/downloaded/range request must recheck current selected-team Finance/file authority; hash possession and a prior delivered copy grant nothing.

## Focused verification and handoff

The parent registered test:finance-native-render for @nessie/api and the Turbo dependency path. With DATABASE_URL and TZ=UTC exported, run on Maxis:

~~~text
pnpm exec turbo run test:finance-native-render --filter=@nessie/api --concurrency=1
~~~

The committed api/test/finance-native-render.test.ts supplies 30 cases through normal test discovery. It independently reads PDF streams/ToUnicode maps and checks real bytes, Czech text, exact large decimals, issue/supply/due dates, accepted policy/version, invoice/credit facts, original versus credited components, stable hashes/bytes, 50-line pagination, page bounds, markup/action/resource safety, source/profile omission, structural refusals, failure recovery, a supplied GB fixture and excessive-pagination refusal. These are renderer checks, not legal, writer, ACL or UI acceptance.

The worker used Minis, Windows, Node 24.17.0, in the isolated t3/native-finance-document-render worktree at C:/Users/ondre/.t3/worktrees/Nessie/t3-c5ad8630, initially clean at 256bba323ffa2c94d6d797c0cce097d0b6ab335a. Only bounded source-level checks ran. A 256 MiB no-emit TypeScript check covered the six renderer modules and focused test file; ESLint used this worktree's repository rules. The worker used a temporary source-only schema adapter and integrity-verified npm archives under ignored .artifacts, without installing/building the application or consuming another checkout's application dist.

Direct machine-interface checks produced a one-page synthetic CZ invoice and a two-page synthetic CZ credit, recovered their Unicode text from real PDF streams, and reproduced identical bytes. Eight additional source checks exercised immutable input, key-order determinism, newline-decimal refusal, scope refusal, missing-glyph recovery, inert hostile markup/no fetch, 9007199254740993.01 CZK and a complete 50-line/ten-page output. Their source revision is the worker commit reported in the coordinator handoff; they do not establish the supported packaged runtime.

The worker did not run the committed package suite through Turbo, a dependency build, DB, browser, visual PDF inspection, native app or production-image check. No external artifact or screenshot was published from Minis. The parent owns those bounded supported-runtime and visual checks on Maxis, including synthetic GB/CZ invoices/credits, first/continuation/final pages, missing-font recovery, authenticated download/range/revocation and the real Finance detail doorway. No central build-progress, release-audit or evaluation file is changed, and no case is marked complete.

## Customer-facing output before first publication

Parent review removed internal line/component IDs, policy/catalogue codes and renderer-version footers from visible customer output. Line and correction references use human row numbers; full original IDs, policy references, input commitment and render version remain in immutable machine evidence. Page counts, accepted commercial facts and legal statements remain visible. This changes an unpublished candidate; no historical issued bytes or released renderer are rewritten. The updated renderer cases and visual PDF inspection still require Maxis execution.

The PDF safety evaluation reads dictionary keys recursively, including stream dictionaries and nested arrays, without scanning compressed font bytes as PDF syntax. A separate adversarial case inserts prohibited catalogue entries and checks that inspection rejects them. The pagination fixture stays within the draft description limit and checks schema admission before exercising the 250-page renderer limit.

Czech credit labels describe positive reduction magnitudes as Snížení základu and Snížení daně, rather than describing them as the corrected remaining amounts. The dictionary safety check permits pdf-lib's empty page annotation arrays and rejects actual annotation/action entries.

## Coherent invoice and credit display

Invoice validation checks the frozen quantity, price, discount and tax inputs against their accepted calculation through the same pinned exact-money version. It refuses a mismatched composition; it never replaces accepted amounts with a fresh result or applies current country rules. The large-decimal fixture supplies a matching exact price/tax basis.

Credits display original quantity separately from accepted reduction net/tax/total. Retained original unit price and discount are not labelled as the reduction's own price. The original values stay in committed machine evidence. Default Invoice/Credit note identity remains visible when an accepted custom title is present; the title is additional text. Czech and English credit totals explicitly say Total reduction/Celkové snížení. Thirty focused cases include both output formats, custom-title credits and malformed invoice compositions. These unpublished changes still require fresh Maxis execution and actual PDF visual inspection.
