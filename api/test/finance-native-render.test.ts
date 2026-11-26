import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { PDFDocument, PDFName, PDFDict, PDFArray, PDFRawStream, decodePDFRawStream } from 'pdf-lib'
import { canonicalExecutorJson } from '@nessie/schemas'
import { FINANCE_NATIVE_RENDER_VERSION, FinanceNativeRenderError,
  FinanceNativeRenderLayoutSchema as FinanceNativeRenderInputSchema,
  type FinanceNativeRenderLayout as FinanceNativeRenderInput } from '../src/services/finance-native-render/contract.js'
import { readFinanceNativeRenderLayout } from '../src/services/finance-native-render/validate.js'
import { financeRenderBlocks } from '../src/services/finance-native-render/content.js'
import { financeNativePrintable, financeRenderSha256 } from '../src/services/finance-native-render/printable.js'
import { financeNativePdf } from '../src/services/finance-native-render/pdf.js'

// Layout-only regressions exercise unsupported synthetic money/markup shapes too.
// Full legal-source admission is covered separately in finance-native-render-source.test.ts.
function renderFinanceNativePrintable(raw: FinanceNativeRenderInput) {
  const input = readFinanceNativeRenderLayout(raw)
  return { inputHash: financeRenderSha256(FINANCE_NATIVE_RENDER_VERSION + '\n' + canonicalExecutorJson(input)),
    printable: financeNativePrintable(input, financeRenderBlocks(input)) }
}
async function renderFinanceNativeDocument(raw: FinanceNativeRenderInput) {
  const input = readFinanceNativeRenderLayout(raw)
  return { ...renderFinanceNativePrintable(input), pdf: await financeNativePdf(input, financeRenderBlocks(input)) }
}

const id = (value: number) => '10000000-0000-4000-8000-' + String(value).padStart(12, '0')
const field = <T>(value: T) => ({ value, source: { kind: 'entered' as const } })
const reference = { organizationId: id(1), teamId: id(2), provider: 'deepcrm' as const,
  authorityBindingId: id(3), nativeObjectId: 'business', nativeRecordId: 'synthetic-customer' }
const address = { lines: [field('Dlouhá 12')], locality: field('Říčany'),
  postalCode: field('251 01'), countryCode: field('CZ') }
function invoice(locale: FinanceNativeRenderInput['locale'] = 'en-GB'): FinanceNativeRenderInput {
  return {
    renderVersion: FINANCE_NATIVE_RENDER_VERSION, locale,
    document: { kind: 'invoice', documentId: id(4), documentVersion: 1, number: 'SYN-2026-001',
      issueDate: '2026-11-08', supplyDate: '2026-11-07', taxPointDate: '2026-11-08' },
    issuer: { schemaVersion: 1, reference: { organizationId: id(1), teamId: id(2),
      issuerId: id(5), configurationVersion: 1 },
    business: { legalName: 'Syntetická společnost s.r.o.',
      postalAddress: { lines: ['Dlouhá 12'], locality: 'Říčany', postalCode: '251 01', countryCode: 'CZ' },
      registrations: [{ scheme: 'IČO', value: 'SYNTHETIC-ONLY' }],
      taxRegistrations: [{ scheme: 'DIČ', value: 'SYNTHETIC-NOT-VALID' }] },
    issuingCountryCode: 'CZ', defaultCurrencyCode: 'CZK',
    ruleset: { id: 'synthetic-cz-fixture', version: 'fixture-1' },
    retentionPolicy: { id: 'synthetic-retention', version: 'fixture-1' } },
    content: { schemaVersion: 1, billTo: { role: 'business', reference,
      commercial: { legalName: field('Žluťoučký kůň s.r.o.'), address,
        registration: field('SYNTHETIC-BUYER'), taxIdentifier: field('SYNTHETIC-TAX') } },
    payer: null, deliveryContact: null, serviceLocation: null, issuerIntent: {},
    currency: field('CZK'), issueDate: field('2026-11-08'), dueDate: field('2026-11-30'),
    terms: field('Pouze syntetický doklad. Neprovádět platbu.'),
    lines: [{ lineId: 'line-1', description: field('Příliš žluťoučký kůň úpěl ďábelské ódy.'),
      quantity: field('1'), unitPrice: field('100'), discountPercent: field('0'),
      tax: field({ mode: 'exclusive' as const, components: [{ componentId: 'vat', ratePercent: '21' }] }) }],
    evidence: [] },
    accepted: { policyVersion: 'finance-line-half-up-v1', currencyCatalogueVersion: 'finance-currencies-v1',
      currency: 'CZK', precision: 2, lines: [{ lineId: 'line-1', netAmount: '100.00',
        taxComponents: [{ componentId: 'vat', amount: '21.00' }], grossAmount: '121.00' }],
      netAmount: '100.00', taxAmount: '21.00', grossAmount: '121.00' },
    acceptedText: { title: null, statements: ['Syntetická ukázka, nikoli daňové posouzení.'] },
    issuerCommercial: { issuerContact: 'accounts@synthetic.invalid',
      czechRegisterEntry: 'Městský soud v Praze, oddíl C, vložka SYN-123' },
    correction: null,
  }
}
function credit(): FinanceNativeRenderInput {
  const value = invoice('cs-CZ')
  const original = structuredClone(value.accepted)
  value.document = { ...value.document, kind: 'credit_note', documentId: id(6), number: 'SYN-CREDIT-001' }
  value.accepted = { ...value.accepted, lines: [{ lineId: 'line-1', netAmount: '10.00',
    taxComponents: [{ componentId: 'vat', amount: '2.10' }], grossAmount: '12.10' }],
  netAmount: '10.00', taxAmount: '2.10', grossAmount: '12.10' }
  value.correction = { original: { documentId: id(4), documentVersion: 1, number: 'SYN-2026-001',
    issueDate: '2026-11-08', issuer: value.issuer.reference, accepted: original },
  eventDate: '2026-11-07', reason: 'Syntetická částečná oprava ceny.',
  lines: [{ creditLineId: 'line-1', originalLineId: 'line-1' }] }
  return value
}
const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')
const failure = (code: string) => (error: unknown) => error instanceof FinanceNativeRenderError
  && error.code === code && error.message === code

/** Independent inspection of real PDF streams and Unicode maps, not renderer layout helpers. */
async function inspectPdf(bytes: Buffer) {
  const pdf = await PDFDocument.load(bytes, { updateMetadata: false })
  const pages: Array<{ text: string; baselines: number[] }> = []
  for (const page of pdf.getPages()) {
    const fonts = page.node.Resources()!.lookup(PDFName.of('Font'), PDFDict)
    const maps = new Map<string, Map<string, string>>()
    for (const [name, ref] of fonts.entries()) {
      const font = pdf.context.lookup(ref, PDFDict)
      const unicode = font.lookup(PDFName.of('ToUnicode'))
      assert.ok(unicode instanceof PDFRawStream)
      const cmap = Buffer.from(decodePDFRawStream(unicode).decode()).toString('utf8')
      const mapping = new Map<string, string>()
      for (const section of cmap.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
        for (const pair of section[1]!.matchAll(/<([a-fA-F0-9]+)>\s*<([a-fA-F0-9]+)>/g)) {
          const target = pair[2]!.match(/.{4}/g)!.map(hex => String.fromCharCode(parseInt(hex, 16))).join('')
          mapping.set(pair[1]!.toUpperCase(), target)
        }
      }
      maps.set(name.asString().slice(1), mapping)
    }
    const contents = page.node.Contents()
    const streams = contents instanceof PDFArray ? contents.asArray() : [contents!]
    let fontName = ''
    let text = ''
    const baselines: number[] = []
    for (const ref of streams) {
      const stream = pdf.context.lookup(ref)
      assert.ok(stream instanceof PDFRawStream)
      const content = Buffer.from(decodePDFRawStream(stream).decode()).toString('utf8')
      const operations = /\/([^\s]+) [\d.]+ Tf|<([a-fA-F0-9]+)> Tj|1 0 0 1 ([\d.]+) ([\d.]+) Tm/g
      for (const op of content.matchAll(operations)) {
        if (op[1]) fontName = op[1]
        if (op[2]) {
          const mapping = maps.get(fontName)!
          for (const code of op[2].match(/.{4}/g)!) text += mapping.get(code.toUpperCase()) ?? '?'
        }
        if (op[3]) {
          assert.ok(Number(op[3]) >= 40 && Number(op[3]) <= 555)
          baselines.push(Number(op[4]))
        }
      }
    }
    pages.push({ text, baselines })
  }
  return { pdf, pages, text: pages.map(page => page.text).join('') }
}

/** Read dictionary structure only; compressed font bytes can contain arbitrary PDF-like tokens. */
function assertNoPdfActions(pdf: PDFDocument) {
  const forbidden = new Set(['JavaScript', 'URI', 'OpenAction', 'AA', 'EmbeddedFiles', 'Annots'])
  const inspect = (object: unknown): void => {
    if (object instanceof PDFRawStream) inspect(object.dict)
    else if (object instanceof PDFArray) object.asArray().forEach(inspect)
    else if (object instanceof PDFDict) {
      for (const [key, value] of object.entries()) {
        const resolved = pdf.context.lookup(value)
        if (key.decodeText() === 'Annots' && resolved instanceof PDFArray && resolved.size() === 0) continue
        assert.equal(forbidden.has(key.decodeText()), false, key.asString())
        inspect(value)
      }
    }
  }
  pdf.context.enumerateIndirectObjects().forEach(([, object]) => inspect(object))
}

test('PDF action inspection rejects actual catalogue actions and page annotations', async () => {
  const plain = await PDFDocument.create()
  plain.addPage().node.set(PDFName.of('Annots'), plain.context.obj([]))
  assertNoPdfActions(plain)
  for (const name of ['JavaScript', 'URI', 'OpenAction', 'AA', 'EmbeddedFiles', 'Annots']) {
    const pdf = await PDFDocument.create()
    pdf.catalog.set(PDFName.of(name), pdf.context.obj({ S: 'JavaScript' }))
    assert.throws(() => assertNoPdfActions(pdf), new RegExp('/' + name))
  }
})

test('real Czech PDF preserves Unicode, exact amounts, dates and document particulars', async () => {
  const input = invoice('cs-CZ')
  const result = await renderFinanceNativeDocument(input)
  assert.equal(result.pdf.bytes.subarray(0, 5).toString(), '%PDF-')
  assert.equal(result.pdf.sha256, hash(result.pdf.bytes))
  assert.equal(result.printable.sha256, hash(result.printable.bytes))
  const inspected = await inspectPdf(result.pdf.bytes)
  for (const expected of ['Faktura', 'Žluťoučký kůň s.r.o.', 'Příliš žluťoučký kůň úpěl ďábelské ódy.',
    '100.00 CZK', '21.00 CZK', '121.00 CZK', '08. 11. 2026', '07. 11. 2026']) {
    assert.ok(inspected.text.includes(expected), expected)
  }
  for (const internal of ['finance-line-half-up-v1', 'finance-currencies-v1', 'synthetic-cz-fixture',
    'line-1', 'finance-native-document-v2']) assert.equal(inspected.text.includes(internal), false, internal)
  assert.equal(inspected.pdf.getAuthor(), '')
  assert.equal(inspected.pdf.getCreationDate()?.toISOString(), '2026-11-08T00:00:00.000Z')
  assert.equal(result.pdf.pageCount, inspected.pdf.getPageCount())
  assert.ok(inspected.pages.every(page => page.baselines.every(y => y >= 25 && y <= 802)))
})

test('same immutable input produces identical bytes and hashes independently of object key order', async () => {
  const input = invoice()
  const reverse = (value: unknown): unknown => Array.isArray(value) ? value.map(reverse)
    : value && typeof value === 'object'
      ? Object.fromEntries(Object.entries(value).reverse().map(([key, entry]) => [key, reverse(entry)])) : value
  const first = await renderFinanceNativeDocument(input)
  const second = await renderFinanceNativeDocument(reverse(input) as FinanceNativeRenderInput)
  assert.equal(first.inputHash, second.inputHash)
  assert.deepEqual(first.printable.bytes, second.printable.bytes)
  assert.deepEqual(first.pdf.bytes, second.pdf.bytes)
  input.document.documentVersion++
  assert.notEqual(renderFinanceNativePrintable(input).inputHash, first.inputHash)
})

test('accepted large decimals are printed without floating-point conversion', async () => {
  const input = invoice()
  input.content.lines[0]!.unitPrice = field('9007199254740993.01')
  input.content.lines[0]!.tax = field({ mode: 'exclusive', components: [{ componentId: 'vat', ratePercent: '0' }] })
  input.accepted = { ...input.accepted, lines: [{ lineId: 'line-1', netAmount: '9007199254740993.01',
    taxComponents: [{ componentId: 'vat', amount: '0.00' }], grossAmount: '9007199254740993.01' }],
  netAmount: '9007199254740993.01', taxAmount: '0.00', grossAmount: '9007199254740993.01' }
  const result = await renderFinanceNativeDocument(input)
  assert.ok((await inspectPdf(result.pdf.bytes)).text.includes('9007199254740993.01 CZK'))
  assert.ok(result.printable.bytes.toString().includes('9007199254740993.01 CZK'))
})

test('credit shows original versus credited components and exact cumulative-rounding evidence', async () => {
  const input = credit()
  const original = input.correction!.original.accepted
  original.lines[0] = { lineId: 'line-1', netAmount: '0.03',
    taxComponents: [{ componentId: 'vat', amount: '0.01' }], grossAmount: '0.04' }
  Object.assign(original, { netAmount: '0.03', taxAmount: '0.01', grossAmount: '0.04' })
  input.accepted.lines[0] = { lineId: 'line-1', netAmount: '0.01',
    taxComponents: [{ componentId: 'vat', amount: '0.01' }], grossAmount: '0.02' }
  Object.assign(input.accepted, { netAmount: '0.01', taxAmount: '0.01', grossAmount: '0.02' })
  const result = await renderFinanceNativeDocument(input)
  const inspected = await inspectPdf(result.pdf.bytes)
  for (const expected of ['Dobropis', 'Původní faktura', 'SYN-2026-001', 'SYN-CREDIT-001',
    'Původní základ', 'Snížení základu', 'Původní daň', 'Snížení daně', '0.03 CZK', '0.01 CZK', '0.02 CZK']) {
    assert.ok(inspected.text.includes(expected), expected)
  }
})

test('multipage lines retain every description and repeat table headings within page bounds', async () => {
  const input = invoice()
  input.content.lines = Array.from({ length: 50 }, (_, index) => ({
    ...structuredClone(input.content.lines[0]!), lineId: 'L' + index,
    description: field('SYNTHETIC-ROW-' + index + ' ' + 'Česká položka '.repeat(12)),
  }))
  input.accepted.lines = input.content.lines.map(line => ({ lineId: line.lineId, netAmount: '100.00',
    taxComponents: [{ componentId: 'vat', amount: '21.00' }], grossAmount: '121.00' }))
  Object.assign(input.accepted, { netAmount: '5000.00', taxAmount: '1050.00', grossAmount: '6050.00' })
  const result = await renderFinanceNativeDocument(input)
  const inspected = await inspectPdf(result.pdf.bytes)
  assert.ok(result.pdf.pageCount > 3)
  for (let index = 0; index < 50; index++) assert.ok(inspected.text.includes('SYNTHETIC-ROW-' + index + ' '))
  assert.ok(inspected.pages.filter(page => page.text.includes('Description')).length > 1)
  assert.ok(inspected.pages.every(page => page.baselines.length > 0 && page.baselines.every(y => y >= 25 && y <= 802)))
})

test('commercial markup stays escaped text; generated PDF has no actions or remote resources', async t => {
  const input = invoice()
  const hostile = '</style><script>fetch("https://invalid.example/secret")</script>'
    + '<img src="file:///etc/passwd"><a href="javascript:evil()">x</a>'
  input.content.lines[0]!.description.value = hostile
  input.content.terms!.value = hostile
  input.acceptedText.title = '<iframe src="https://invalid.example"></iframe>'
  t.mock.method(globalThis, 'fetch', () => { throw new Error('unexpected network request') })
  const result = await renderFinanceNativeDocument(input)
  const html = result.printable.bytes.toString()
  assert.ok(html.includes('&lt;script&gt;'))
  assert.doesNotMatch(html, /<(script|img|iframe|a|link|base|form)\b/i)
  assert.match(html, /default-src &#39;none&#39;/)
  assert.match(html, /font-src &#39;none&#39;/)
  const inspected = await inspectPdf(result.pdf.bytes)
  assert.ok(inspected.text.includes('fetch("https://invalid.example/secret")'))
  assertNoPdfActions(inspected.pdf)
})

test('document values stay in content, while references, sources and arbitrary profile metadata never print', async () => {
  const input = invoice()
  input.content.lines[0]!.description.source = { kind: 'crm', reference,
    fieldKey: 'private-field-locator', authorityVersion: 'private-version', schemaVersion: 'private-schema',
    recordVersion: null, observedAt: '2026-11-08T00:00:00.000Z' }
  const result = await renderFinanceNativeDocument(input)
  const inspected = await inspectPdf(result.pdf.bytes)
  const html = result.printable.bytes.toString()
  for (const hidden of [reference.nativeRecordId, reference.authorityBindingId, reference.teamId,
    'private-field-locator', 'private-version', 'private-schema']) {
    assert.ok(!html.includes(hidden))
    assert.ok(!inspected.text.includes(hidden))
  }
  const invalid = { ...input, actorProfile: { email: 'secret-profile@example.invalid' } }
  assert.throws(() => renderFinanceNativePrintable(invalid as FinanceNativeRenderInput), failure('invalid_input'))
})

test('a render failure does not mutate the snapshot and a later valid render recovers', async () => {
  const input = invoice()
  input.content.lines[0]!.description.value = 'Unsupported glyph: 漢'
  const frozen = JSON.stringify(input)
  await assert.rejects(renderFinanceNativeDocument(input), failure('unsupported_glyph'))
  assert.equal(JSON.stringify(input), frozen)
  input.content.lines[0]!.description.value = 'Supported Czech: Říčany'
  assert.ok((await renderFinanceNativeDocument(input)).pdf.bytes.length > 1000)
})

const invalidCases: Array<[string, (input: FinanceNativeRenderInput) => void, string]> = [
  ['wrong team', input => { input.issuer.reference = { ...input.issuer.reference, teamId: id(99) } }, 'scope_mismatch'],
  ['wrong date', input => { input.document.supplyDate = '2026-02-30' }, 'invalid_input'],
  ['issue date differs', input => { input.content.issueDate!.value = '2026-11-07' }, 'inconsistent_snapshot'],
  ['missing issuer evidence', input => { delete input.issuer.business.legalName }, 'inconsistent_snapshot'],
  ['duplicate line', input => { input.accepted.lines.push(input.accepted.lines[0]!) }, 'inconsistent_snapshot'],
  ['currency mismatch', input => { input.accepted.currency = 'GBP' }, 'inconsistent_snapshot'],
  ['wrong precision', input => { input.accepted.precision = 3 }, 'inconsistent_snapshot'],
  ['exponent', input => { input.accepted.netAmount = '1e2' }, 'inconsistent_snapshot'],
  ['wrong gross', input => { input.accepted.grossAmount = '120.99' }, 'inconsistent_snapshot'],
  ['trailing newline in accepted total', input => { input.accepted.netAmount = '100.00\n' }, 'inconsistent_snapshot'],
  ['wrong tax sum', input => { input.accepted.taxAmount = '20.99' }, 'inconsistent_snapshot'],
  ['missing component', input => { input.accepted.lines[0]!.taxComponents = [] }, 'inconsistent_snapshot'],
  ['missing original', input => { input.document.kind = 'credit_note' }, 'inconsistent_snapshot'],
  ['bidi override', input => { input.content.lines[0]!.description.value = 'price\u202e001' }, 'unsupported_glyph'],
]
for (const [label, change, code] of invalidCases) {
  test('refuses ' + label + ' with a structural error', () => {
    const input = invoice()
    change(input)
    assert.throws(() => renderFinanceNativePrintable(input), failure(code))
  })
}
test('refuses credit with a foreign issuer, unknown line or excessive original component', () => {
  const input = credit()
  input.correction!.original.issuer = { ...input.issuer.reference, issuerId: id(99) }
  assert.throws(() => renderFinanceNativePrintable(input), failure('scope_mismatch'))
  input.correction!.original.issuer = input.issuer.reference
  input.correction!.lines[0]!.originalLineId = 'missing-original'
  assert.throws(() => renderFinanceNativePrintable(input), failure('inconsistent_snapshot'))
  input.correction!.lines[0]!.originalLineId = 'line-1'
  input.accepted.lines[0]!.taxComponents[0]!.amount = '21.01'
  input.accepted.lines[0]!.grossAmount = '31.01'
  Object.assign(input.accepted, { netAmount: '10.00', taxAmount: '21.01', grossAmount: '31.01' })
  assert.throws(() => renderFinanceNativePrintable(input), failure('inconsistent_snapshot'))
})
test('refuses a retired render contract without accepting a new current version silently', () => {
  const input = { ...invoice(), renderVersion: 'unrecognized-contract' }
  assert.throws(() => renderFinanceNativePrintable(input as FinanceNativeRenderInput), failure('unsupported_version'))
})

test('GB issuer uses only supplied legal text and exact GBP evidence', async () => {
  const input = invoice()
  input.issuer.issuingCountryCode = 'GB'
  input.issuer.defaultCurrencyCode = 'GBP'
  input.issuer.ruleset = { id: 'synthetic-gb-fixture', version: 'fixture-1' }
  input.issuer.business = { legalName: 'Synthetic Example Ltd',
    postalAddress: { lines: ['1 Example Street'], locality: 'London', countryCode: 'GB' },
    registrations: [], taxRegistrations: [] }
  input.content.billTo.commercial = { legalName: field('Synthetic Buyer Ltd'),
    address: { lines: [field('2 Example Street')], locality: field('London'), countryCode: field('GB') } }
  input.content.currency = field('GBP')
  input.accepted.currency = 'GBP'
  input.content.lines[0]!.tax = field({ mode: 'exclusive' as const,
    components: [{ componentId: 'vat', ratePercent: '20' }] })
  input.accepted.lines[0]!.taxComponents[0]!.amount = '20.00'
  input.accepted.lines[0]!.grossAmount = '120.00'
  Object.assign(input.accepted, { taxAmount: '20.00', grossAmount: '120.00' })
  input.acceptedText = { title: 'Synthetic invoice', statements: ['Supplied wording only. Do not pay.'] }
  const result = await renderFinanceNativeDocument(input)
  const inspected = await inspectPdf(result.pdf.bytes)
  for (const expected of ['Synthetic invoice', 'Synthetic Example Ltd', '120.00 GBP', '08/11/2026',
    'Supplied wording only. Do not pay.']) assert.ok(inspected.text.includes(expected), expected)
  assert.ok(!inspected.text.includes('VAT invoice'))
  assert.ok(!inspected.text.includes('synthetic-gb-fixture'))
})

test('bounded rendering refuses excessive pagination without altering issued evidence', async () => {
  const input = invoice()
  const components = Array.from({ length: 10 }, (_, index) => ({
    componentId: ('SYNTHETIC-COMPONENT-' + index + '-').padEnd(100, 'x'), ratePercent: '21',
  }))
  input.content.lines = Array.from({ length: 500 }, (_, index) => ({
    ...structuredClone(input.content.lines[0]!), lineId: 'limit-line-' + index,
    description: field('Česká položka\n'.repeat(30)),
    tax: field({ mode: 'exclusive' as const, components }),
  }))
  input.accepted.lines = input.content.lines.map(line => ({ lineId: line.lineId, netAmount: '100.00',
    taxComponents: components.map(component => ({ componentId: component.componentId, amount: '21.00' })),
    grossAmount: '310.00' }))
  Object.assign(input.accepted, { netAmount: '50000.00', taxAmount: '105000.00', grossAmount: '155000.00' })
  assert.equal(FinanceNativeRenderInputSchema.safeParse(input).success, true)
  const before = JSON.stringify(input)
  await assert.rejects(renderFinanceNativeDocument(input), failure('render_limit_exceeded'))
  assert.equal(JSON.stringify(input), before)
})

test('canonically decomposed Czech text prints with its composed Unicode glyphs', async () => {
  const input = invoice('cs-CZ')
  input.content.lines[0]!.description.value = 'Říčany, žluťoučký kůň'.normalize('NFD')
  const result = await renderFinanceNativeDocument(input)
  assert.ok((await inspectPdf(result.pdf.bytes)).text.includes('Říčany, žluťoučký kůň'))
  assert.ok(result.printable.bytes.toString().includes('Říčany, žluťoučký kůň'))
})


test('credit reductions keep their identity and never label original prices as reduction prices', async () => {
  for (const locale of ['en-GB', 'cs-CZ'] as const) {
    const input = credit(); input.locale = locale
    input.acceptedText = { title: 'Accepted custom title', statements: [] }
    const result = await renderFinanceNativeDocument(input)
    const text = (await inspectPdf(result.pdf.bytes)).text
    const html = result.printable.bytes.toString()
    for (const expected of [locale === 'cs-CZ' ? 'Dobropis' : 'Credit note',
      locale === 'cs-CZ' ? 'Původní množství' : 'Original quantity',
      locale === 'cs-CZ' ? 'Celkové snížení' : 'Total reduction', '10.00 CZK', '2.10 CZK', '12.10 CZK']) {
      assert.ok(text.includes(expected), expected); assert.ok(html.includes(expected), expected)
    }
    assert.equal(text.includes('Unit price'), false)
    assert.equal(text.includes('Jednotková cena'), false)
    assert.equal(html.includes('100 CZK'), false)
  }
})

test('an invoice cannot join accepted totals to unrelated quantity, price, discount or tax inputs', async () => {
  for (const fieldName of ['quantity', 'unitPrice', 'discountPercent'] as const) {
    const input = invoice(); input.content.lines[0]![fieldName].value = '2'
    await assert.rejects(renderFinanceNativeDocument(input), failure('inconsistent_snapshot'))
  }
  const input = invoice()
  if (input.content.lines[0]!.tax.value.mode !== 'none')
    input.content.lines[0]!.tax.value.components[0]!.ratePercent = '20'
  await assert.rejects(renderFinanceNativeDocument(input), failure('inconsistent_snapshot'))
})
