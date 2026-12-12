# Invoicing countries and receipt export evidence

The user selected the UK and Czech Republic first, with an editable initial country suggestion from the organisation owner. The saved choice belongs to the team’s commercial issuer configuration. Read any owner-country suggestion through UOA; do not persist a duplicate owner profile. Missing, unsupported or conflicting owner-country information requires an explicit choice. Later owner changes must not rewrite configured issuers or issued documents. GBP and CZK are proposed defaults that still require explicit configuration and supported money rules.

Read the [first UK/Czech native-invoicing contract](native-invoicing-uk-cz.md) for official requirements, the owner-country source gap and implementation prerequisites.

## What Receipts in Order already contains

Inspected on 8 November 2026 at clean source revision 8ab43b823902270d9e891396360b607b0309c3e1. This was a read-only code and route inspection; no export, third-party import or legal compliance test ran. The source is rafiki270/receiptsinorder.com.

| Country or scope | Implemented source and reachable doorway | What this establishes |
| --- | --- | --- |
| Czech Republic | [Czech package builder](https://github.com/rafiki270/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/API/src/services/czech-export.js), Export detail → Export data → Czech formats | POHODA received-invoice XML, Money S3 XML, HELIOS Red EX_PRI0.TXT, universal bills/suppliers/VAT CSVs and linked evidence are authored. Money S3’s bundled README requires the receiving installation’s XSD. |
| Germany | [DATEV package builder](https://github.com/rafiki270/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/API/src/services/datev-export.js), Export detail → Export data → Germany → DATEV | A Buchungsstapel CSV, original evidence ZIP and receipt-to-booking manifest are authored. |
| France | [French package builder](https://github.com/rafiki270/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/API/src/services/france-export.js), Export detail → Export data → France | Purchases, VAT-summary and supplier CSVs, original attachments, manifests and import guidance are authored. |
| UK, US, Canada, Australia, Germany, France and global | [Spreadsheet presets](https://github.com/rafiki270/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/API/src/utils/export-presets.js) and [spreadsheet generation](https://github.com/rafiki270/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/API/src/services/exports.js) | Tax column names, date locale and CSV delimiter vary. These presets do not calculate country-specific liabilities or issue invoices. |

The [actual export route](https://github.com/rafiki270/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/API/src/routes/exports.js) imports and dispatches all three package builders for czech/datev/france. The [ExportDataCard](https://github.com/rafiki270/receiptsinorder.com/blob/8ab43b823902270d9e891396360b607b0309c3e1/Admin/src/components/features/ExportDataCard/ExportDataCard.tsx) exposes those formats. These are implemented doorways, beyond market-study documents. Their runtime and accountant import behavior remain unverified in this task. The public spreadsheet tutorial describes XLSX/CSV exports from Ready source documents.

## Reuse decision

UK and Czech remain the first native issuance targets. Germany and France have useful accounting-export research and format implementations for a later investigation. The US, Canadian and Australian spreadsheet presets contribute formatting conventions only. No additional native issuance country is admitted by this source inspection. Nessie’s supported issuer-ruleset registry remains empty until issuance rules are implemented and verified.

Reuse the evidence-linking and manifest requirements as design input. Before reusing implementation, define a separate format adapter behind Nessie’s existing exact-money, source-access and document-evidence contracts. Do not copy receipt-to-supplier export assumptions into outgoing customer invoices. In particular, the Czech POHODA builder emits receivedInvoice and the existing exporters contain Number/toFixed conversions, rate-bucket heuristics and default account/currency choices. Those choices cannot establish Nessie’s exact amounts, tax classification or explicit issuer intent. No source was copied or changed.

## Testable implementation prerequisites

- [ ] Read an eligible current UOA owner country and verify missing/unsupported/conflicting owner cases without persisting identity fields.
- [ ] Let an authorised person override the suggested issuer country and currency; verify that later owner changes preserve the saved issuer choice.
- [ ] Establish versioned UK and Czech tax, invoice fields, numbering, correction and retention policies from current official sources. Record supported cases and explicit exclusions.
- [ ] Test each proposed adapter with exact-decimal zero, unknown, negative/correction, multiple VAT components and non-default currencies; never round or guess missing input to satisfy a format.
- [ ] Verify incoming supplier-bill versus outgoing sales-invoice semantics and immutable economic identity on every export/re-import path.
- [ ] Generate synthetic evidence packages through the supported interface, import them into each claimed target product/version and inspect the actual result. Record rejected or version-specific formats.
- [ ] Preserve original source-file rights during generation and delivery, with denied/missing-source and expiry recovery cases.
- [ ] Keep a country unavailable until its complete issuance flow, legal evidence and correction/retention cases pass; formatting or source availability alone cannot activate it.
