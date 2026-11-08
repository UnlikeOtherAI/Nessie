# Native Finance invoice and credit rendering

The public renderer consumes the core's mandatory financeNativeLegalRenderSource. It renders a prepared immutable commercial snapshot; neither rendering nor an issuer download proves legal issue, responsibility, recipient effort, tax recognition or customer availability. No route, grant, issue action, customer message, public share or bank operation is enabled by this module.

## Input and output

Import renderFinanceNativeDocument, renderFinanceNativePrintable, FINANCE_NATIVE_RENDER_VERSION and FinanceNativeRenderInputSchema from api/src/services/finance-native-render/index.ts.

The strict public input has only renderVersion, locale (en-GB or cs-CZ), and legalSource. legalSource contains the original FinanceNativeDocument, full FinanceNativeDocumentEvidence, required typed issuerCommercial (issuerContact and czechRegisterEntry), and customerAvailability: not_asserted. It is supplied by the server behind current original Finance/source authority. Client-provided JSON is never an issuance or output authority.

The renderer calls financeNativeLegalRenderSource again, verifies the full evidence commitment and matching commercial facts, and derives layout from it. It prints issuer contact and the Czech register entry. Corrections print their retained event date, original invoice reference, reason and positive reduction amounts. Original quantity is taken from the original line; original prices are never labelled as reduction prices. Invoice and credit identities stay explicit. No unretained title, due date, legal statement, payer, payment link or delivery success is invented.

Invoice content/calculation/issuer must match the original legal evidence. The core render-source boundary also binds credit descriptions, exact quantities, tax inputs and accepted calculation to the sealed original and accepted correction mapping; mismatched rows refuse without resealing evidence. Credit components must match the actual accepted correction result. Credit output prints the original sealed commercial issuer and contact, even when the stored correction references a later issuer configuration. Current issuer fields never replace that original legal snapshot. The renderer does not grant cumulative credit capacity.

Internal layout modules retain exact-money consistency, inert text escaping, Unicode and pagination checks. Layout types are not the public render request. Tests of those internals include explicitly synthetic shapes outside country-rule support; they do not establish legal admission.

renderFinanceNativePrintable returns HTML bytes/hash, render version, inputHash, document identity and version. renderFinanceNativeDocument adds PDF bytes/hash and pageCount. inputHash commits the strict full public input with the render version and canonicalExecutorJson. Artifact storage additionally commits original source-file pins in its own inputHash. Neither commitment grants access.

## Template history and local resources

The unpublished template is now finance-native-document-v2. Version 1 never had a published artifact store. This change does not rewrite an issued historical PDF. Existing frozen output is read byte-for-byte; missing output for an unsupported retired template refuses rather than being regenerated with current labels. Future template changes must preserve existing saved-source decoders and retained bytes.

PDF output uses the pinned local pdf-lib 1.17.1, @pdf-lib/fontkit 1.1.1 and @fontsource/noto-sans 5.2.10 assets. It starts no browser and fetches no remote resources. The local Latin and Latin Extended font hashes remain:

| Font file | SHA-256 |
| --- | --- |
| noto-sans-latin-400-normal.woff | 18e2e5b23a9bc5e8e636d6c7984b8ac6635aefc1c497ed1c5012f3c637761b91 |
| noto-sans-latin-ext-400-normal.woff | 7d1342e0aff3b553fd479b7375d5d16b1c029b0ccb1f0d6077fd012ee895506a |

Include the fonts' OFL licence through normal dependency distribution. Unsupported glyphs refuse. PDF dates use the original issue date at UTC midnight. Printed amounts use accepted decimal strings and bigint consistency checks, never floating-point money. Unsafe control/direction characters refuse; display text normalises to NFC.

Limits remain 4 MiB canonical input, 16 MiB per output and 250 PDF pages. Printable HTML escapes commercial values, has no external resource or script capability, and contains a fixed hash-bound stylesheet CSP. Private preview also receives an HTTP sandbox policy from artifact delivery. Metadata omits source locators, actor profiles and commercial document names.

## Refusals and recovery

FinanceNativeRenderError exposes only structural code and retryable. Codes remain invalid_input, unsupported_version, scope_mismatch, inconsistent_snapshot, unsupported_glyph, font_unavailable, render_limit_exceeded and pdf_failed. Only font_unavailable and pdf_failed are transient environment failures.

A failed render must recover through the same frozen artifact input, not a new issue operation or number. HTML and PDF are separate formats. See [frozen artifacts](finance-native-artifacts.md) for persistence, failed-history retention, authenticated named downloads and byte ranges.

## Verification status

Section 08 runs only bounded source syntax/exact-config ESLint and isolated source QA on Minis. All authored renderer, artifact and database suites remain **UNEXECUTED here**. No PDF visual, browser, native, dependency build, database, server or production-image check is claimed.

The existing test:finance-native-render command discovers finance-native-render.test.ts (lower-level layout/PDF safety regressions) and finance-native-render-source.test.ts (mandatory full-source and GB/CZ invoice/correction cases). Parent-owned package/Turbo wiring must also register the artifact suite described in its guide. Run supported tests through Turbo with DATABASE_URL and TZ=UTC on the reserved Maxis environment.

The parent must inspect actual GB/CZ PDFs and HTML, issuer contact/register/date particulars, original quantity versus reductions, first/continuation/final pages, glyph/font failure recovery and unchanged frozen hashes. Visual inspection is required before acceptance. No acceptance checklist or historical failure evidence is changed by this guide.
