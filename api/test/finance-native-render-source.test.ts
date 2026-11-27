import test from 'node:test'
import assert from 'node:assert/strict'
import { inspectPdf } from './finance-native-render-pdf.fixture.js'
import { renderFinanceNativeDocument, renderFinanceNativePrintable, FinanceNativeRenderError,
  type FinanceNativeRenderInput } from '../src/services/finance-native-render/index.js'
import { financeNativeLegalRenderSource } from '../src/services/finance-native-core/rendering.js'
import { financeNativeArtifactFixture } from './finance-native-artifacts.fixture.js'

const refused = (code: string) => (error: unknown) => error instanceof FinanceNativeRenderError && error.code === code
test('public renderer requires the full typed legal source and issuer particulars', () => {
  const input = financeNativeArtifactFixture()
  const absent = { ...input, legalSource: undefined } as unknown as FinanceNativeRenderInput
  assert.throws(() => renderFinanceNativePrintable(absent),
    refused('invalid_input'))
  const missing = structuredClone(input)
  delete (missing.legalSource.issuerCommercial as { issuerContact?: string }).issuerContact
  assert.throws(() => renderFinanceNativePrintable(missing), refused('invalid_input'))
  const changed = structuredClone(input)
  changed.legalSource.issuerCommercial.issuerContact = 'substituted@synthetic.invalid'
  assert.throws(() => renderFinanceNativePrintable(changed), refused('inconsistent_snapshot'))
})
test('both formats retain issuer contact, Czech register entry and explicit reduction identity', async () => {
  for (const country of ['GB', 'CZ'] as const) for (const credit of [false, true]) {
    const input = financeNativeArtifactFixture(country, credit)
    const before = JSON.stringify(input)
    const rendered = await renderFinanceNativeDocument(input)
    const html = rendered.printable.bytes.toString()
    const pdf = await inspectPdf(rendered.pdf.bytes)
    for (const output of [html, pdf.text]) {
      assert.ok(output.includes('accounts@synthetic.invalid'))
      assert.ok(output.includes(country === 'CZ' ? 'Dodavatel s.r.o.' : 'Issuer Ltd'))
      assert.ok(output.includes(country === 'CZ' ? '110 00' : 'AB1 2CD'))
      assert.ok(output.includes(country === 'CZ' ? '251 01' : 'AB2 3EF'))
      if (country === 'CZ') assert.ok(output.includes('vložka SYN-123'))
      if (credit) {
        for (const value of [country === 'CZ' ? 'Dobropis' : 'Credit note',
          country === 'CZ' ? 'Celkové snížení' : 'Total reduction',
          country === 'CZ' ? '09. 11. 2026' : '09/11/2026', '10.00']) assert.ok(output.includes(value), value)
        assert.equal(output.includes('Jednotková cena'), false)
        assert.equal(output.includes('Unit price'), false)
        assert.ok(output.includes(country === 'CZ' ? 'Původní množství: 2' : 'Original quantity: 2'))
      }
    }
    assert.equal(JSON.stringify(input), before)
    assert.equal(pdf.pages.length, rendered.pdf.pageCount)
    assert.deepEqual((await renderFinanceNativeDocument(input)).pdf.bytes, rendered.pdf.bytes)
    assert.equal(input.legalSource.customerAvailability, 'not_asserted')
  }
})
test('tampered document or legal evidence is refused without accepting a new composition', () => {
  for (const mutate of [
    (input: FinanceNativeRenderInput) => { input.legalSource.document.content.lines[0]!.quantity.value = '500' },
    (input: FinanceNativeRenderInput) => { input.legalSource.legalEvidence.evidenceHash = 'a'.repeat(64) },
  ]) {
    const input = financeNativeArtifactFixture()
    mutate(input)
    assert.throws(() => renderFinanceNativePrintable(input), refused('inconsistent_snapshot'))
  }
})
test('a retired template is never silently rerendered using new labels', () => {
  const input = financeNativeArtifactFixture()
  const retired = { ...input, renderVersion: 'finance-native-document-v1' } as unknown as FinanceNativeRenderInput
  assert.throws(() => renderFinanceNativePrintable(retired), refused('unsupported_version'))
})
test('a correction binds accepted amounts and prints the original commercial issuer', () => {
  const input = financeNativeArtifactFixture('CZ', true)
  input.legalSource.document.calculation.netAmount = '9.00'
  assert.throws(() => renderFinanceNativePrintable(input))
  const changed = financeNativeArtifactFixture('GB', true)
  changed.legalSource.document.issuerConfiguration.business.legalName = 'Changed current issuer'
  const rendered = renderFinanceNativePrintable(changed).printable.bytes.toString()
  assert.ok(rendered.includes('Issuer Ltd'))
  assert.equal(rendered.includes('Changed current issuer'), false)
})

test('K01: unchanged sealed credit evidence cannot authorize separately corrupted description, quantity or tax rate', () => {
  for (const mutate of [
    (input: FinanceNativeRenderInput) => { input.legalSource.document.content.lines[0]!.quantity.value = '7' },
    (input: FinanceNativeRenderInput) => {
      input.legalSource.document.content.lines[0]!.description.value = 'Not the accepted original description'
    },
    (input: FinanceNativeRenderInput) => {
      input.legalSource.document.content.lines[0]!.tax.value = {
        mode: 'exclusive', components: [{ componentId: 'vat', ratePercent: '99' }] }
    },
  ]) {
    const input = financeNativeArtifactFixture('CZ', true)
    const evidence = JSON.stringify(input.legalSource.legalEvidence)
    mutate(input)
    assert.throws(() => financeNativeLegalRenderSource(input.legalSource.document, input.legalSource.legalEvidence),
      { reason: 'evidence_mismatch' })
    assert.throws(() => renderFinanceNativePrintable(input), refused('inconsistent_snapshot'))
    assert.equal(JSON.stringify(input.legalSource.legalEvidence), evidence, 'never reseal evidence to match a corrupt row')
  }
})
