import test from 'node:test'
import assert from 'node:assert/strict'
import { deflateSync } from 'node:zlib'
import { randomUUID } from 'node:crypto'
import { PDFDocument, PDFArray, PDFDict, PDFRawStream } from 'pdf-lib'
import {
  DEFAULT_FINANCE_INVOICE_APPEARANCE,
  FinanceInvoiceAppearanceSchema,
  type FinanceInvoiceTemplate,
} from '@nessie/schemas/finance-invoice-appearance'
import { FINANCE_NATIVE_EU_UK_ISSUER_RULESETS } from '@nessie/schemas/finance-invoicing-jurisdictions'
import { FINANCE_MONEY_POLICY_VERSION } from '@nessie/schemas/finance-money'
import { calculateFinanceInvoice } from '../src/services/finance-money/invoice.js'
import {
  FINANCE_NATIVE_RENDER_VERSION,
  FinanceInvoiceLogoError,
  FinanceNativeRenderError,
  canonicalizeAndInspectInvoiceLogoBytes,
  inspectInvoiceLogoBytes,
  renderFinanceInvoiceSamplePreview,
  type FinanceNativeRenderLayout,
} from '../src/services/finance-native-render/index.js'

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let i = 0; i < 256; i++) {
    let c = i
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1)
    table[i] = c >>> 0
  }
  return table
})()

function crc32(buf: Buffer): number {
  let c = 0xffffffff
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 0xff]! ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length, 0)
  const typeBuf = Buffer.from(type, 'ascii')
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0)
  return Buffer.concat([len, typeBuf, data, crc])
}

/** Generate a real, spec-valid solid-colour RGB PNG buffer of given dimensions. */
function makeSolidPng(width: number, height: number): Buffer {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 2 // RGB
  ihdr[10] = 0
  ihdr[11] = 0
  ihdr[12] = 0
  const rowLen = 1 + width * 3
  const raw = Buffer.alloc(rowLen * height)
  for (let y = 0; y < height; y++) {
    const base = y * rowLen
    raw[base] = 0 // filter None
    for (let x = 0; x < width; x++) {
      raw[base + 1 + x * 3] = 0x15
      raw[base + 2 + x * 3] = 0x22
      raw[base + 3 + x * 3] = 0x35
    }
  }
  const idat = deflateSync(raw)
  return Buffer.concat([sig, pngChunk('IHDR', ihdr), pngChunk('IDAT', idat), pngChunk('IEND', Buffer.alloc(0))])
}

const entered = <T>(value: T) => ({ value, source: { kind: 'entered' as const } })

function sampleLayout(options: {
  country: 'GB' | 'CZ' | 'GR' | 'BG'
  locale: 'en-GB' | 'cs-CZ' | 'el-GR' | 'bg-BG'
  currency: 'GBP' | 'CZK' | 'EUR'
  legalName: string
  description: string
  appearance?: FinanceNativeRenderLayout['appearance']
}): FinanceNativeRenderLayout {
  const rule = FINANCE_NATIVE_EU_UK_ISSUER_RULESETS.find(r => r.issuingCountryCode === options.country)!
  const orgId = randomUUID()
  const teamId = randomUUID()
  const lines = [{
    lineId: 'line-1',
    description: entered(options.description),
    quantity: entered('2'),
    unitPrice: entered('150.00'),
    discountPercent: entered('0'),
    tax: entered({ mode: 'exclusive' as const, components: [{ componentId: 'vat', ratePercent: '20' }] }),
  }]
  return {
    renderVersion: FINANCE_NATIVE_RENDER_VERSION,
    locale: options.locale,
    document: {
      documentId: randomUUID(),
      documentVersion: 1,
      kind: 'invoice',
      number: `${options.country}-2026-0001`,
      issueDate: '2026-12-20',
      supplyDate: '2026-12-20',
      taxPointDate: '2026-12-20',
    },
    issuer: {
      schemaVersion: 1,
      reference: { organizationId: orgId, teamId, issuerId: randomUUID(), configurationVersion: 1 },
      business: {
        legalName: options.legalName,
        postalAddress: {
          lines: ['10 Innovation Road'],
          locality: 'Capital',
          postalCode: '10000',
          countryCode: options.country,
        },
        registrations: [{ scheme: 'REG', value: '12345678' }],
        taxRegistrations: [{ scheme: 'VAT', value: `${options.country}123456789` }],
      },
      issuingCountryCode: options.country,
      defaultCurrencyCode: options.currency,
      ruleset: rule.reference,
      retentionPolicy: rule.retentionPolicy,
    },
    issuerCommercial: {
      issuerContact: 'billing@unlikeotherai.invalid',
      czechRegisterEntry: options.country === 'CZ' ? 'Městský soud v Praze, C 12345' : null,
    },
    ...(options.appearance ? { appearance: options.appearance } : {}),
    content: {
      schemaVersion: 1,
      billTo: {
        role: 'business',
        reference: {
          organizationId: orgId, teamId, provider: 'deepcrm',
          authorityBindingId: randomUUID(), nativeObjectId: 'business', nativeRecordId: 'cust-1',
        },
        commercial: {
          legalName: entered('Customer Business Ltd'),
          address: {
            lines: [entered('42 Client Street')],
            locality: entered('Client City'),
            postalCode: entered('20000'),
            countryCode: entered(options.country),
          },
        },
      },
      payer: null, deliveryContact: null, serviceLocation: null, issuerIntent: {},
      currency: entered(options.currency),
      issueDate: entered('2026-12-20'),
      dueDate: entered('2027-01-03'),
      terms: entered('Payment due within 14 days.'),
      lines,
      evidence: [],
    },
    accepted: calculateFinanceInvoice({
      policyVersion: FINANCE_MONEY_POLICY_VERSION,
      currency: options.currency,
      lines: lines.map(l => ({
        lineId: l.lineId, quantity: l.quantity.value, unitPrice: l.unitPrice.value,
        discountPercent: l.discountPercent.value, tax: l.tax.value,
      })),
    }),
    acceptedText: {
      title: null,
      statements: ['Registered in England and Wales'],
    },
    correction: null,
  }
}

test('inspectInvoiceLogoBytes accepts valid PNG and rejects SVG, HTML, tiny, oversized, and corrupt files', async () => {
  const valid = await inspectInvoiceLogoBytes(makeSolidPng(64, 32))
  assert.equal(valid.mimeType, 'image/png')
  assert.equal(valid.width, 64)
  assert.equal(valid.height, 32)
  assert.match(valid.sha256, /^[0-9a-f]{64}$/)

  await assert.rejects(
    inspectInvoiceLogoBytes(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')),
    (err: unknown) => err instanceof FinanceInvoiceLogoError && err.code === 'unsupported_format',
  )
  await assert.rejects(
    inspectInvoiceLogoBytes(Buffer.alloc(0)),
    (err: unknown) => err instanceof FinanceInvoiceLogoError && err.code === 'unsupported_format',
  )
  await assert.rejects(
    inspectInvoiceLogoBytes(Buffer.alloc(2 * 1024 * 1024 + 1)),
    (err: unknown) => err instanceof FinanceInvoiceLogoError && err.code === 'too_large',
  )
  await assert.rejects(
    inspectInvoiceLogoBytes(makeSolidPng(8, 8)),
    (err: unknown) => err instanceof FinanceInvoiceLogoError && err.code === 'invalid_dimensions',
  )
  const corruptPng = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.from('not-a-valid-ihdr-chunk-at-all'),
  ])
  await assert.rejects(
    inspectInvoiceLogoBytes(corruptPng),
    (err: unknown) => err instanceof FinanceInvoiceLogoError && err.code === 'corrupt_image',
  )

  // Canonicalization strips trailing polyglot payloads and produces a clean re-encoded PNG
  const polyglotPng = Buffer.concat([makeSolidPng(64, 32), Buffer.from('<script>alert("xss")</script>')])
  const canonical = await canonicalizeAndInspectInvoiceLogoBytes(polyglotPng)
  assert.equal(canonical.mimeType, 'image/png')
  assert.equal(canonical.width, 64)
  assert.equal(canonical.height, 32)
  assert.equal(canonical.bytes.toString('latin1').includes('<script>'), false)
})

test('statutory particulars cannot be hidden by appearance toggles and white accent cannot obscure sample watermark', async () => {
  const appearance = FinanceInvoiceAppearanceSchema.parse({
    ...DEFAULT_FINANCE_INVOICE_APPEARANCE,
    accentColor: '#FFFFFF',
    showUnitPrice: false,
    showTaxBreakdown: false,
    showDiscountColumn: false,
  })
  const layout = sampleLayout({
    country: 'GB',
    locale: 'en-GB',
    currency: 'GBP',
    legalName: 'UnlikeOtherAI Ltd',
    description: 'Statutory particulars test',
    appearance,
  })
  const rendered = await renderFinanceInvoiceSamplePreview(layout, { sampleWatermark: true })
  const html = rendered.printable.bytes.toString('utf8')
  // Unit price and VAT rate breakdown must still render despite showUnitPrice: false / showTaxBreakdown: false.
  assert.ok(html.includes('150.00 GBP'), 'Unit price must remain visible')
  assert.ok(html.includes('20%'), 'VAT rate breakdown must remain visible')
  // Fixed high-contrast red watermark must be present despite #FFFFFF accent color.
  assert.ok(html.includes('#b91c1c'), 'Sample watermark must use fixed high-contrast red')

  // Non-VAT / reverse-charge invoice omits misleading 0.00 VAT total row.
  const noTaxLayout = sampleLayout({
    country: 'GB',
    locale: 'en-GB',
    currency: 'GBP',
    legalName: 'UnlikeOtherAI Ltd',
    description: 'Non-VAT supply',
    appearance,
  })
  noTaxLayout.content.lines[0]!.tax = entered({ mode: 'none' })
  noTaxLayout.accepted = calculateFinanceInvoice({
    policyVersion: FINANCE_MONEY_POLICY_VERSION,
    currency: 'GBP',
    lines: [{ lineId: 'line-1', quantity: '2', unitPrice: '150.00', discountPercent: '0', tax: { mode: 'none' } }],
  })
  const noTaxRendered = await renderFinanceInvoiceSamplePreview(noTaxLayout)
  const noTaxHtml = noTaxRendered.printable.bytes.toString('utf8')
  assert.equal(noTaxHtml.includes('<td>0.00 GBP</td>'), false, 'Non-VAT invoice must not print misleading 0.00 VAT row')
  assert.equal(noTaxHtml.includes('<td>Tax</td>'), false, 'Non-VAT invoice must omit Tax total row')
})

test('PDF and HTML render across all 4 templates with embedded PNG logo, strict CSP, payment details, and XSS escaping', async () => {
  const logo = await inspectInvoiceLogoBytes(makeSolidPng(120, 48))
  const templates: readonly FinanceInvoiceTemplate[] = ['classic', 'modern', 'minimal', 'executive']

  for (const template of templates) {
    const appearance = FinanceInvoiceAppearanceSchema.parse({
      ...DEFAULT_FINANCE_INVOICE_APPEARANCE,
      template,
      accentColor: '#0D6E52',
      logoPlacement: template === 'minimal' ? 'right' : template === 'executive' ? 'center' : 'left',
      logoSize: 'medium',
      headerNote: 'Thanks <script>alert(1)</script>',
      footerNote: 'Company footer note',
      paymentDetails: {
        accountHolder: 'UnlikeOtherAI Ltd',
        bankName: 'Monzo Bank',
        iban: 'GB29NWBK60161331926819',
        bic: 'MONZGB2L',
        ukSortCode: '04-00-04',
        ukAccountNumber: '12345678',
      },
    })
    const rendered = await renderFinanceInvoiceSamplePreview(
      sampleLayout({
        country: 'GB',
        locale: 'en-GB',
        currency: 'GBP',
        legalName: 'UnlikeOtherAI Ltd',
        description: 'AI platform engineering',
        appearance,
      }),
      { logo, sampleWatermark: true },
    )
    const pdfLatin = rendered.pdf.bytes.toString('latin1')
    assert.ok(pdfLatin.startsWith('%PDF-'), `${template} must produce a valid PDF`)
    const loadedPdf = await PDFDocument.load(rendered.pdf.bytes)
    const forbidden = new Set(['JavaScript', 'URI', 'OpenAction', 'AA', 'EmbeddedFiles', 'Annots'])
    const inspectDict = (object: unknown): void => {
      if (object instanceof PDFRawStream) inspectDict(object.dict)
      else if (object instanceof PDFArray) object.asArray().forEach(inspectDict)
      else if (object instanceof PDFDict) {
        for (const [k, v] of object.entries()) {
          const resolved = loadedPdf.context.lookup(v)
          if (k.decodeText() === 'Annots' && resolved instanceof PDFArray && resolved.size() === 0) continue
          assert.equal(forbidden.has(k.decodeText()), false, `${template} PDF must not contain /${k.decodeText()}`)
          inspectDict(v)
        }
      }
    }
    loadedPdf.context.enumerateIndirectObjects().forEach(([, object]) => inspectDict(object))
    const html = rendered.printable.bytes.toString('utf8')
    assert.ok(html.includes('img-src data:'), `${template} HTML with verified logo permits data: images`)
    assert.ok(html.includes('data:image/png;base64,'), `${template} HTML embeds verified logo`)
    assert.equal(html.includes('<script>alert(1)</script>'), false, 'HTML must escape script payloads')
    assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'))
    assert.ok(html.includes('GB29NWBK60161331926819'))
    assert.ok(html.includes('04-00-04'))
  }

  // Without logo: strict img-src 'none' and zero <img> tags
  const noLogo = await renderFinanceInvoiceSamplePreview(
    sampleLayout({
      country: 'GB',
      locale: 'en-GB',
      currency: 'GBP',
      legalName: 'UnlikeOtherAI Ltd',
      description: 'Plain invoice',
    }),
    { logo: null, sampleWatermark: false },
  )
  const noLogoHtml = noLogo.printable.bytes.toString('utf8')
  assert.ok(noLogoHtml.includes("img-src 'none'"))
  assert.equal(noLogoHtml.includes('<img'), false)
})

test('PDF renderer supports Greek, Bulgarian Cyrillic, and Czech diacritics while rejecting unsupported CJK glyphs', async () => {
  const greek = await renderFinanceInvoiceSamplePreview(
    sampleLayout({
      country: 'GR',
      locale: 'el-GR',
      currency: 'EUR',
      legalName: 'Ελληνική Τεχνολογία Α.Ε.',
      description: 'Υπηρεσίες ανάπτυξης λογισμικού',
    }),
    { sampleWatermark: true },
  )
  assert.ok(greek.pdf.bytes.toString('latin1').startsWith('%PDF-'))
  assert.ok(greek.printable.bytes.toString('utf8').includes('ΤΙΜΟΛΟΓΙΟ'))

  const bulgarian = await renderFinanceInvoiceSamplePreview(
    sampleLayout({
      country: 'BG',
      locale: 'bg-BG',
      currency: 'EUR',
      legalName: 'Български Софтуер ЕООД',
      description: 'Софтуерно инженерство и консултации',
    }),
    { sampleWatermark: true },
  )
  assert.ok(bulgarian.pdf.bytes.toString('latin1').startsWith('%PDF-'))
  assert.ok(bulgarian.printable.bytes.toString('utf8').includes('ФАКТУРА'))

  const czech = await renderFinanceInvoiceSamplePreview(
    sampleLayout({
      country: 'CZ',
      locale: 'cs-CZ',
      currency: 'CZK',
      legalName: 'UnlikeOtherAI Česká s.r.o.',
      description: 'Vývoj softwaru a konzultace — Příliš žluťoučký kůň',
    }),
    { sampleWatermark: true },
  )
  assert.ok(czech.pdf.bytes.toString('latin1').startsWith('%PDF-'))

  await assert.rejects(
    renderFinanceInvoiceSamplePreview(
      sampleLayout({
        country: 'GB',
        locale: 'en-GB',
        currency: 'GBP',
        legalName: 'UnlikeOtherAI Ltd',
        description: 'Unsupported CJK 漢字',
      }),
    ),
    (err: unknown) => err instanceof FinanceNativeRenderError && err.code === 'unsupported_glyph',
  )
})

test('mixed-rate French invoice renders per-rate taxable subtotals and VAT amounts (BOI-TVA-DED-40-10-10)', async () => {
  const base = sampleLayout({
    country: 'FR',
    locale: 'fr-FR',
    currency: 'EUR',
    legalName: 'Société Exemple SAS',
    description: 'Conseil standard 1',
  })
  const mixedLayout: FinanceNativeRenderLayout = {
    ...base,
    content: {
      ...base.content,
      lines: [
        {
          lineId: 'fr-1',
          description: entered('Conseil standard A'),
          quantity: entered('1'),
          unitPrice: entered('100.00'),
          discountPercent: entered('0'),
          tax: entered({ mode: 'exclusive', components: [{ componentId: 'vat', ratePercent: '20' }] }),
        },
        {
          lineId: 'fr-2',
          description: entered('Conseil standard B'),
          quantity: entered('2'),
          unitPrice: entered('100.00'),
          discountPercent: entered('0'),
          tax: entered({ mode: 'exclusive', components: [{ componentId: 'vat', ratePercent: '20' }] }),
        },
        {
          lineId: 'fr-3',
          description: entered('Fourniture taux réduit'),
          quantity: entered('1'),
          unitPrice: entered('50.00'),
          discountPercent: entered('0'),
          tax: entered({ mode: 'exclusive', components: [{ componentId: 'vat', ratePercent: '5.5' }] }),
        },
      ],
    },
    accepted: {
      ...base.accepted,
      netAmount: '350.00',
      taxAmount: '62.75',
      grossAmount: '412.75',
      lines: [
        { lineId: 'fr-1', netAmount: '100.00', taxAmount: '20.00', grossAmount: '120.00', taxComponents: [{ componentId: 'vat', amount: '20.00' }] },
        { lineId: 'fr-2', netAmount: '200.00', taxAmount: '40.00', grossAmount: '240.00', taxComponents: [{ componentId: 'vat', amount: '40.00' }] },
        { lineId: 'fr-3', netAmount: '50.00', taxAmount: '2.75', grossAmount: '52.75', taxComponents: [{ componentId: 'vat', amount: '2.75' }] },
      ],
    },
  }
  const rendered = await renderFinanceInvoiceSamplePreview(mixedLayout, { sampleWatermark: false })
  const html = rendered.printable.bytes.toString('utf8')
  assert.ok(html.includes('<th>Taux</th><th>Total HT</th><th>TVA</th>'), 'Mixed-rate summary table headers missing')
  assert.ok(html.includes('<td>20%</td><td>300.00 EUR</td><td>60.00 EUR</td>'), '20% rate taxable base subtotal missing')
  assert.ok(html.includes('<td>5.5%</td><td>50.00 EUR</td><td>2.75 EUR</td>'), '5.5% rate taxable base subtotal missing')
  assert.ok(rendered.pdf.bytes.toString('latin1').startsWith('%PDF-'))
})
