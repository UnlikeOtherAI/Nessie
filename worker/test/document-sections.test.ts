import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { Readable } from 'node:stream'
import test from 'node:test'
import { PDFDocument } from 'pdf-lib'
import { documentTextSections } from '@nessie/knowledge'
import { DOCUMENT_SOURCE_MAX_BYTES } from '@nessie/schemas'
import { readDocumentInSections, type DocumentReaderMessage } from '../src/documents/section-reader.js'
import { readDocumentBytes } from '../src/documents/source.js'
import { chooseDocumentResearchModel } from '../src/documents/research-model.js'
import { buildPdf } from './pdf-fixture.js'

const collect = async (bytes: Buffer, filename: string, startPage = 0, skipSections = 0) => {
  const messages: DocumentReaderMessage[] = []
  await readDocumentInSections({ bytes, filename, mime: 'application/octet-stream', startPage, skipSections },
    async message => { messages.push(message) })
  return messages
}

test('sections preserve Unicode, exact boundaries, tails and empty PDF pages', () => {
  const text = `${'😀'.repeat(6_000)}Tail č 100%_value`
  const sections = [...documentTextSections(text)]
  assert.equal(sections.length, 2)
  assert.equal(sections[0]!.content.length, 12_000)
  assert.equal(sections[0]!.endOffset, 6_000)
  assert.equal(sections[1]!.startOffset, 6_000)
  assert.equal(sections.map(section => section.content).join(''), text)
  assert.equal([...documentTextSections('', 3, 42, 9)][0]!.pageNumber, 9)
  assert.equal([...documentTextSections('x'.repeat(6_000), 0, 0, 1)].length, 1)
})

test('whole-file reader reaches PDF page 65 and resumes at the acknowledged page', async () => {
  const bytes = buildPdf(Array.from({ length: 65 }, (_, i) => `Original page ${i + 1}`))
  const messages = await collect(bytes, 'long.pdf', 39)
  const pages = messages.filter(message => message.kind === 'page')
  assert.equal(pages.length, 26)
  assert.equal(pages[0]!.page, 40)
  assert.equal(pages.at(-1)!.text, 'Original page 65')
  assert.ok(pages.every(page => !page.ocrBytes))
  assert.equal(messages.at(-1)!.kind, 'done')
})

test('OCR receives one physical page with stable bytes and its original page number', async () => {
  const bytes = buildPdf(['Native', null, 'Last'])
  const first = (await collect(bytes, 'mixed.pdf')).find(message => message.kind === 'page' && message.page === 2)
  const second = (await collect(bytes, 'mixed.pdf', 1)).find(message => message.kind === 'page' && message.page === 2)
  assert.ok(first?.kind === 'page' && first.ocrBytes)
  assert.ok(second?.kind === 'page' && second.ocrBytes)
  assert.equal((await PDFDocument.load(first.ocrBytes)).getPageCount(), 1)
  const hash = (buffer: Buffer) => createHash('sha256').update(buffer).digest('hex')
  assert.equal(hash(first.ocrBytes), hash(second.ocrBytes))
})

test('text beyond the former 500k output bound is available and prefix resume does not repeat it', async () => {
  const bytes = Buffer.from(`${'a'.repeat(510_000)}Exact tail invoice 9`)
  const messages = await collect(bytes, 'large.txt', 0, 84)
  const sections = messages.flatMap(message => message.kind === 'sections' ? message.sections : [])
  assert.equal(sections[0]!.index, 84)
  assert.match(sections.at(-1)!.text, /Exact tail invoice 9$/)
  assert.equal(sections.map(section => section.text).join(''), bytes.toString().slice(84 * 6_000))
})

test('readable Apple content uses the same section protocol as agent research', async () => {
  const bytes = await readFile(new URL('./fixtures/documents/sample.pages', import.meta.url))
  const messages = await collect(bytes, 'sample.pages')
  assert.match(messages.flatMap(message => message.kind === 'sections' ? message.sections.map(s => s.text) : []).join(''),
    /Hello World from Pages/)
})

test('the consumer can fail or stop a native reader without acknowledging more pages', async () => {
  let pages = 0
  await assert.rejects(readDocumentInSections({ bytes: buildPdf(['one', 'two']), filename: 'x.pdf',
    mime: 'application/pdf', startPage: 0, skipSections: 0 }, async message => {
    if (message.kind === 'page') { pages++; throw new Error('Database commit failed') }
  }), /Database commit failed/)
  assert.equal(pages, 1)
  const controller = new AbortController()
  controller.abort(new Error('Person stopped the run'))
  await assert.rejects(readDocumentInSections({ bytes: Buffer.from('x'), filename: 'x.txt', mime: 'text/plain',
    startPage: 0, skipSections: 0 }, async () => undefined, controller.signal), /Person stopped/)
})

test('large source reads pass the old 20 MiB bound and stop at the new actual-byte bound', async () => {
  const bytes = await readDocumentBytes(Readable.from([Buffer.alloc(21 * 1024 * 1024)]), DOCUMENT_SOURCE_MAX_BYTES)
  assert.equal(bytes.length, 21 * 1024 * 1024)
  const stream = Readable.from([Buffer.alloc(8), Buffer.alloc(9)])
  await assert.rejects(readDocumentBytes(stream, 16), /extraction limit/)
  assert.equal(stream.destroyed, true)
})


test('research chooses a listed helper by published rates and never treats unknown pricing as free', () => {
  const models = ['expensive', 'cheap', 'unknown'].map(model => ({ provider: 'allowed', providerDisplayName: 'Allowed',
    model, displayName: model }))
  const rates = [{ provider: 'allowed', model: 'expensive', inputPerMillion: 5, outputPerMillion: 10 },
    { provider: 'allowed', model: 'cheap', inputPerMillion: 0.1, outputPerMillion: 0.2 },
    { provider: 'allowed', model: 'unknown', inputPerMillion: null, outputPerMillion: null }]
  assert.deepEqual(chooseDocumentResearchModel(models, rates), { model: 'cheap', provider: 'allowed' })
  assert.equal(chooseDocumentResearchModel(models, rates, 'unknown'), null)
  assert.equal(chooseDocumentResearchModel(models.filter(model => model.model !== 'cheap'), rates)?.model, 'expensive')
  assert.equal(chooseDocumentResearchModel(models, rates, 'cheap', 'blocked'), null)
})


test('blank Word paragraphs and whitespace-only files report no extracted text', async () => {
  const blank = await readFile(new URL('./fixtures/documents/blank.docx', import.meta.url))
  for (const [bytes, filename] of [[blank, 'blank.docx'], [Buffer.from(' \n\t'), 'blank.txt']] as const) {
    const messages = await collect(bytes, filename)
    assert.equal(messages.some(message => message.kind === 'sections'), false)
    assert.equal(messages.at(-1)!.kind, 'done')
  }
})

test('streamed spreadsheet values preserve sparse columns, sheet order, rich strings, cached formulas and Unicode', async () => {
  const { spreadsheetParts, spreadsheetZip } = await import('./spreadsheet-fixture.js')
  const parts = spreadsheetParts(`<row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="inlineStr"><is>
    <r><t><![CDATA[Český ]]></t></r><r><t>😀 &amp; &quot;quotes&quot;</t></r></is></c></row>
    <row r="3"><c r="A3"><f>1+2</f><v>3</v></c><c r="B3" t="b"><v>1</v></c>
    <c r="D3" t="s"><v>1</v></c></row>`,
  '<si><r><t>first,</t></r><r><t>value</t></r><rPh><t>ignore phonetics</t></rPh></si><si><t>_x005F_x000A_</t></si>')
  const messages = await collect(spreadsheetZip(parts), 'sample.xlsx')
  const output = messages.flatMap(message => message.kind === 'sections' ? message.sections.map(s => s.text) : []).join('')
  assert.equal(output, '# Česká data\n"first,value",,"Český 😀 & ""quotes""",\n,,,\n3,TRUE,,_x000A_\n\n')
  assert.doesNotMatch(output, /1\+2|ignore phonetics/)
})

test('spreadsheet batches survive interruption and replay to exactly the same Unicode section prefix', async () => {
  const { spreadsheetParts, spreadsheetZip } = await import('./spreadsheet-fixture.js')
  const rows = Array.from({ length: 5000 }, (_, index) => `<row r="${index + 1}"><c r="A${index + 1}" t="inlineStr">
    <is><t>řádek ${index} 😀 ${'data'.repeat(12)}</t></is></c></row>`).join('')
  const bytes = spreadsheetZip(spreadsheetParts(rows))
  const all = (await collect(bytes, 'many.xlsx')).flatMap(message => message.kind === 'sections' ? message.sections : [])
  let saved = 0
  await assert.rejects(readDocumentInSections({ bytes, filename: 'many.xlsx', mime: 'application/octet-stream',
    startPage: 0, skipSections: 0 }, async message => {
    if (message.kind !== 'sections') return
    assert.ok(message.sections.length <= 20)
    saved += message.sections.length
    if (saved >= 21) throw new Error('Simulated acknowledged-prefix interruption')
  }), /Simulated acknowledged-prefix/)
  assert.ok(saved < all.length, 'usable sections must be delivered before the whole worksheet is finished')
  const remaining = (await collect(bytes, 'many.xlsx', 0, saved))
    .flatMap(message => message.kind === 'sections' ? message.sections : [])
  assert.deepEqual(remaining, all.slice(saved))
  assert.equal(all[0]!.end, 6000)
  assert.equal(all.at(-1)!.index, all.length - 1)
})

test('spreadsheet readers refuse duplicate paths, DOCTYPE, invalid string indexes and oversized XML tokens', async () => {
  const { spreadsheetParts, spreadsheetZip } = await import('./spreadsheet-fixture.js')
  const cases = [
    [...spreadsheetParts(''), ['xl/workbook.xml', '<invalid/>'] as [string, string]],
    spreadsheetParts('<!DOCTYPE row [<!ENTITY x "unsafe">]><row r="1"/>'),
    spreadsheetParts('<row r="1"><c r="A1" t="s"><v>999</v></c></row>'),
    spreadsheetParts(`${'<nested>'.repeat(300)}${'</nested>'.repeat(300)}`),
    spreadsheetParts(`<row r="1"><c r="A1" t="inlineStr"><is><t>${'x'.repeat(140_000)}</t></is></c></row>`),
    spreadsheetParts(`<row r="1"><c r="A1" t="inlineStr"><is><t><![CDATA[${'<>'.repeat(70_000)}]]></t></is></c></row>`),
  ]
  for (const parts of cases) await assert.rejects(collect(spreadsheetZip(parts), 'invalid.xlsx'),
    /unsafe|doctype|Invalid spreadsheet string index|processing limit/i)
})

test('scratch files are outside the checkout and removed after success, rejection and abort', async () => {
  const { access, readdir } = await import('node:fs/promises')
  const { dirname } = await import('node:path')
  const { tmpdir } = await import('node:os')
  const { withDocumentFile } = await import('../src/documents/source.js')
  let path = ''
  await withDocumentFile(Readable.from([Buffer.from('source')]), 100, async value => {
    path = value
    assert.ok(value.startsWith(tmpdir()))
    assert.equal((await readFile(value)).toString(), 'source')
  })
  await assert.rejects(access(dirname(path)))
  await assert.rejects(withDocumentFile(Readable.from([Buffer.from('source')]), 100, async value => {
    path = value
    throw new Error('Commit failed')
  }), /Commit failed/)
  await assert.rejects(access(dirname(path)))
  const abort = new AbortController()
  await assert.rejects(withDocumentFile(Readable.from([Buffer.from('source')]), 100, async value => {
    path = value
    await readDocumentInSections({ path, filename: 'source.txt', mime: 'text/plain', startPage: 0, skipSections: 0 },
      async () => { abort.abort(new Error('Stop preparation')) }, abort.signal)
  }, abort.signal), /Stop preparation/)
  await assert.rejects(access(dirname(path)))
  const before = (await readdir(tmpdir())).filter(name => name.startsWith('nessie-document-')).sort()
  await assert.rejects(withDocumentFile(Readable.from([Buffer.alloc(9)]), 8, async () => undefined), /extraction limit/)
  assert.deepEqual((await readdir(tmpdir())).filter(name => name.startsWith('nessie-document-')).sort(), before)
})


test('spreadsheet date and number styles match the existing formatter while text keeps leading zeros', async () => {
  const { spreadsheetParts, spreadsheetZip } = await import('./spreadsheet-fixture.js')
  const parts = spreadsheetParts(`<row r="1"><c r="A1" s="1"><v>123</v></c>
    <c r="B1" s="2"><v>45292</v></c><c r="C1" s="3"><v>1234.5</v></c>
    <c r="D1" t="inlineStr"><is><t>000123</t></is></c></row>`)
  parts[1]![1] = parts[1]![1].replace('</Relationships>', `<Relationship Id="styles" Target="styles.xml"
    Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles"/></Relationships>`)
  parts.push(['xl/styles.xml', `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
    <numFmts count="3"><numFmt numFmtId="164" formatCode="000000"/>
    <numFmt numFmtId="165" formatCode="yyyy-mm-dd"/><numFmt numFmtId="166" formatCode="#,##0.00"/></numFmts>
    <cellXfs count="4"><xf numFmtId="0"/><xf numFmtId="164"/><xf numFmtId="165"/><xf numFmtId="166"/>
    </cellXfs></styleSheet>`])
  const output = (await collect(spreadsheetZip(parts), 'formatted.xlsx'))
    .flatMap(message => message.kind === 'sections' ? message.sections.map(section => section.text) : []).join('')
  assert.equal(output, '# Česká data\n000123,2024-01-01,"1,234.50",000123\n\n')
})

test('incremental text sections preserve a whitespace tail and enforce the configured total output quota', async () => {
  const { createSectionTextWriter } = await import('../src/documents/section-text-writer.js')
  const sections: Array<{ text: string }> = []
  const writer = createSectionTextWriter(0, async batch => { sections.push(...batch) }, 6003)
  await writer.write('a'.repeat(6000))
  await writer.write(' \n\t')
  await writer.finish()
  assert.equal(sections.map(part => part.text).join(''), `${'a'.repeat(6000)} \n\t`)
  const limited = createSectionTextWriter(0, async () => undefined, 4)
  await assert.rejects(limited.write('😀😀😀😀😀'), /processing limit/)
})

test('a later malformed worksheet cannot hide the prefix already delivered with backpressure', async () => {
  const { spreadsheetParts, spreadsheetZip } = await import('./spreadsheet-fixture.js')
  const rows = Array.from({ length: 500 }, (_, index) => `<row r="${index + 1}"><c r="A${index + 1}" t="inlineStr">
    <is><t>${'source value '.repeat(20)}</t></is></c></row>`).join('')
  const bytes = spreadsheetZip(spreadsheetParts(`${rows}<broken</sheetData>`))
  let saved = 0
  let done = false
  await assert.rejects(readDocumentInSections({ bytes, filename: 'later-error.xlsx', mime: 'application/octet-stream',
    startPage: 0, skipSections: 0 }, async message => {
    if (message.kind === 'sections') saved += message.sections.length
    if (message.kind === 'done') done = true
  }))
  assert.ok(saved > 0, 'prefix must reach the consumer before the reader reaches invalid XML at the tail')
  assert.equal(done, false, 'a partial prefix must never certify complete preparation')
})


test('spreadsheet cache revisions recover failed readers without invalidating completed PDF OCR', async () => {
  const { documentReaderRevision } = await import('@nessie/schemas')
  assert.equal(documentReaderRevision('scan.pdf', 'application/pdf'), 'sections-v1')
  assert.equal(documentReaderRevision('report.docx', 'application/octet-stream'), 'sections-v1')
  assert.equal(documentReaderRevision('source.xlsx', 'application/octet-stream'), 'sections-v2')
  assert.equal(documentReaderRevision('source', 'APPLICATION/VND.MS-EXCEL.SHEET.MACROENABLED.12; charset=binary'),
    'sections-v2')
})

test('real Strict and Transitional XLSX packages retain identical rich, inline, date and styled values', async () => {
  const { namespaceSpreadsheetParts } = await import('./spreadsheet-namespace-fixture.js')
  const { spreadsheetZip } = await import('./spreadsheet-fixture.js')
  const { readOfficeFormat } = await import('../src/documents/office-format-reader.js')
  const expected = '# Namespace values\n"rich,😀",Žluťoučký & <text>,000123,1904-01-02,"1,234.50"\n\n'
  for (const strict of [false, true]) {
    const bytes = spreadsheetZip(namespaceSpreadsheetParts(strict))
    const output = (await collect(bytes, 'namespace.xlsx'))
      .flatMap(message => message.kind === 'sections' ? message.sections.map(part => part.text) : []).join('')
    assert.equal(output, expected, strict ? 'Strict' : 'Transitional')
    const previousReader = await readOfficeFormat(bytes, 'namespace.xlsx', 'application/octet-stream', { allRows: true })
    assert.equal(previousReader.trim(), expected.trim(), 'the previous supported reader must recognize the real package')
  }
})

test('unrecognized workbook roots and part namespaces fail instead of reporting a complete empty workbook', async () => {
  const { namespaceSpreadsheetParts } = await import('./spreadsheet-namespace-fixture.js')
  const { spreadsheetZip } = await import('./spreadsheet-fixture.js')
  for (const partName of ['xl/workbook.xml', 'xl/worksheets/sheet1.xml', 'xl/sharedStrings.xml', 'xl/styles.xml']) {
    const parts = namespaceSpreadsheetParts(true).map(([name, xml]): [string, string] => [name,
      name === partName ? xml.replaceAll('http://purl.oclc.org/ooxml/spreadsheetml/main', 'urn:unknown:spreadsheet') : xml])
    await assert.rejects(collect(spreadsheetZip(parts), 'unknown.xlsx'), /spreadsheet XML namespace/i)
  }
  const wrongRoot = namespaceSpreadsheetParts(false).map(([name, xml]): [string, string] => [name,
    name === 'xl/workbook.xml' ? xml.replaceAll('s:workbook', 's:otherRoot') : xml])
  await assert.rejects(collect(spreadsheetZip(wrongRoot), 'wrong-root.xlsx'), /spreadsheet XML root/i)
})
