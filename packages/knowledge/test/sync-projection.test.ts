import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { Readable } from 'node:stream'
import test from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'

import JSZip from 'jszip'

import {
  createEmptyWorkbook,
  enableXlsxParsing,
  exportXlsxBytes,
  importXlsxBytes,
} from '../src/spreadsheet/engine.js'
import {
  canonicalXlsx,
  digestStream,
  documentFidelity,
  documentFidelityReport,
  documentRendition,
  fileRenditionMetadata,
  htmlToMarkdown,
  markdownToDocumentHtml,
  normalizeHtml,
} from '../src/sync-projection/index.js'
import { EDITOR_PAGES, IMPORTED_PAGES, LOSSY_PAGES } from './sync-projection-corpus.ts'

const sha256 = (value: string | Uint8Array): string => createHash('sha256').update(value).digest('hex')
const EMPTY_SHA256 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'
const BOM = String.fromCharCode(0xfeff)

for (const [name, html] of Object.entries({ ...EDITOR_PAGES, ...IMPORTED_PAGES })) {
  test(`exact round trip: ${name}`, () => {
    assert.deepEqual(documentFidelityReport(html), { fidelity: 'exact', reasons: [] })
    // The plan's rule, spelled out: Markdown back to HTML normalises to the original.
    assert.equal(normalizeHtml(markdownToDocumentHtml(htmlToMarkdown(html))), normalizeHtml(html))
    // A page written back from its own Markdown renders that Markdown again, byte for byte.
    assert.equal(htmlToMarkdown(markdownToDocumentHtml(htmlToMarkdown(html))), htmlToMarkdown(html))
  })
}

for (const [name, { html, reasons }] of Object.entries(LOSSY_PAGES)) {
  test(`lossy and says why: ${name}`, () => {
    assert.deepEqual(documentFidelityReport(html), { fidelity: 'lossy', reasons })
    assert.equal(documentFidelity(html), 'lossy')
  })
}

test('the normaliser is idempotent and its output is the stored shape', () => {
  for (const html of [...Object.values(EDITOR_PAGES), ...Object.values(IMPORTED_PAGES)]) {
    const normal = normalizeHtml(html)
    assert.equal(normalizeHtml(normal), normal)
    assert.equal(markdownToDocumentHtml(htmlToMarkdown(html)), normal)
  }
})

test('the normaliser ignores what the editor regenerates and keeps what it shows', () => {
  assert.equal(
    normalizeHtml('<div class="tableWrapper"><table style="min-width: 50px;"><colgroup><col></colgroup><tbody><tr>'
      + '<th colspan="1" rowspan="1"><p>A</p></th></tr></tbody></table></div><p></p>'),
    normalizeHtml('<table><thead><tr><th>A</th></tr></thead></table>'),
  )
  assert.equal(normalizeHtml('<p><em><strong>x</strong></em></p>'), '<p><strong><em>x</em></strong></p>')
  assert.equal(normalizeHtml('<p><b>x</b> <i>y</i> <del>z</del></p>'), '<p><strong>x</strong> <em>y</em> <s>z</s></p>')
  assert.equal(normalizeHtml('<p><span style="font-weight: 700">x</span></p>'), '<p><strong>x</strong></p>')
  assert.equal(normalizeHtml('<p><b style="font-weight:normal">plain</b></p>'), '<p>plain</p>')
  assert.equal(normalizeHtml('<p><strong><code>c</code></strong></p>'), '<p><code>c</code></p>')
  assert.equal(normalizeHtml('<p>  a \n  b  </p>'), '<p>a b</p>')
  assert.equal(normalizeHtml('<p><a href="javascript:alert(1)">x</a></p>'), '<p>x</p>')
  assert.equal(normalizeHtml('<ul><li>tight</li></ul>'), normalizeHtml('<ul><li><p>tight</p></li></ul>'))
  assert.notEqual(normalizeHtml('<p><u>x</u></p>'), normalizeHtml('<p>x</p>'))
})

test('ordinary pages render as plain, readable Markdown', () => {
  assert.equal(htmlToMarkdown(EDITOR_PAGES['meeting notes with task glyphs']), [
    '# Weekly sync — 3 November',
    '',
    'Attendees: Ondrej, Kateřina, Jakub',
    '',
    '## Decisions',
    '',
    '- Ship the folder sync preview to the UnlikeOtherAI team first.',
    '- Keep spreadsheets **read-only** on disk for now.',
    '',
    '## Action items',
    '',
    '- [ ] Jakub: draft the rollout note by Friday',
    '- [x] Ondrej: book the review slot',
    '',
    'Next meeting: Monday 10:00, same room.',
    '',
  ].join('\n'))
  assert.equal(htmlToMarkdown(EDITOR_PAGES['aligned table']), [
    '## Hiring pipeline',
    '',
    '| Role | Open | Budget |',
    '| --- | :---: | ---: |',
    '| Backend engineer | 2 | €140k |',
    '| Designer | 1 | €90k |',
    '',
  ].join('\n'))
  assert.equal(htmlToMarkdown(EDITOR_PAGES['runbook with a code block and rule']), [
    '# Runbook: restart the API',
    '',
    'Use this when the health check fails for more than five minutes.',
    '',
    '1. Check the dashboard first.',
    '2. Run the restart:',
    '',
    '```bash',
    'ssh deploy@app-1',
    'sudo systemctl restart nessie-api',
    '```',
    '',
    'Then confirm `GET /health` returns `200`. If it does not, page the on-call engineer.',
    '',
    '---',
    '',
    '*Last reviewed by the platform team.*',
    '',
  ].join('\n'))
})

test('text that would be syntax is escaped, and only that', () => {
  const markdown = htmlToMarkdown(EDITOR_PAGES['text Markdown would read as syntax'])
  assert.equal(markdown, [
    '\\# not a heading',
    '',
    '1\\. not a list',
    '',
    '\\- not a bullet',
    '',
    '\\> not a quote',
    '',
    '\\---',
    '',
    '2024\\) a year',
    '',
    'R&D & snake_case_name, C# and 1 < 2, \\[draft\\] \\*star\\* \\_under\\_ \\`tick\\` \\\\ back, ~5 min, '
      + 'https\\:\\/\\/nessie\\.works\\/login and example\\.com',
    '',
    '## Status \\#',
    '',
  ].join('\n'))
})

test('a person\'s Markdown becomes the editor\'s HTML; nothing is refused', () => {
  assert.equal(
    markdownToDocumentHtml('Title\n=====\n\n* one\n* two\n\n- [ ] open\n- [X] done\n\n_em_ and __strong__\n'),
    '<h1>Title</h1><ul><li><p>one</p></li><li><p>two</p></li></ul><ul><li><p>☐ open</p></li><li><p>☑ done</p></li>'
      + '</ul><p><em>em</em> and <strong>strong</strong></p>',
  )
  // A bare URL links, as typing one in the editor does.
  assert.equal(markdownToDocumentHtml('see https://nessie.works'),
    '<p>see <a href="https://nessie.works">https://nessie.works</a></p>')
  // Raw HTML and syntax the editor has no node for become text (plan C27).
  assert.equal(markdownToDocumentHtml('<div onclick="x()">hi</div>\n\n==marked== and H~2~O'),
    '<p>&lt;div onclick="x()"&gt;hi&lt;/div&gt;</p><p>==marked== and H~2~O</p>')
  // An escaped bracket is text, never a task.
  assert.equal(markdownToDocumentHtml('- \\[ ] literal'), '<ul><li><p>[ ] literal</p></li></ul>')
})

test('line endings: LF out, CRLF and a BOM accepted in', () => {
  const markdown = htmlToMarkdown(EDITOR_PAGES['onboarding checklist with nested ordered list and quote'])
  assert.ok(!markdown.includes('\r'))
  assert.ok(!markdown.startsWith(BOM))
  assert.ok(markdown.endsWith('.\n') && !markdown.endsWith('\n\n'))
  const crlf = `${BOM}${markdown.replace(/\n/g, '\r\n')}`
  assert.equal(markdownToDocumentHtml(crlf), markdownToDocumentHtml(markdown))
  assert.equal(markdownToDocumentHtml(markdown.replace(/\n/g, '\r')), markdownToDocumentHtml(markdown))
})

test('an empty page is a zero-byte file', () => {
  for (const html of ['', '<p></p>', '<p></p><p>  </p>', null, undefined]) {
    assert.equal(htmlToMarkdown(html), '')
    const rendition = documentRendition(html)
    assert.equal(rendition.byteLength, 0)
    assert.equal(rendition.sha256, EMPTY_SHA256)
    assert.equal(rendition.fidelity, 'exact')
  }
  assert.equal(markdownToDocumentHtml(''), '')
})

test('document hashes are byte-stable and name the served bytes', () => {
  for (const html of Object.values(EDITOR_PAGES)) {
    const first = documentRendition(html)
    const second = documentRendition(html)
    assert.equal(first.sha256, second.sha256)
    assert.ok(first.bytes.equals(second.bytes))
    assert.equal(first.sha256, sha256(first.bytes))
    assert.equal(first.byteLength, Buffer.byteLength(first.markdown, 'utf8'))
    assert.equal(first.extension, 'md')
  }
  const note = documentRendition(EDITOR_PAGES['one-line note'])
  assert.equal(note.sha256, sha256(
    'Short note to self: call the landlord about the heating. Their number is in the shared contacts.\n',
  ))
  // Any visible change is a different file.
  assert.notEqual(documentRendition('<p>one</p>').sha256, documentRendition('<p>one.</p>').sha256)
})

test('body unicode survives as written, NFD included', () => {
  const nfd = `Cafe${String.fromCharCode(0x301)}`
  const nfc = 'Café'
  const html = `<p>Příliš žluťoučký kůň 🚀 日本語 עברית ${nfd} ${nfc}</p>`
  const markdown = htmlToMarkdown(html)
  assert.equal(markdown, `Příliš žluťoučký kůň 🚀 日本語 עברית ${nfd} ${nfc}\n`)
  assert.ok(markdown.includes(nfd) && markdown.includes(nfc))
  assert.equal(documentFidelity(html), 'exact')
  assert.equal(markdownToDocumentHtml(markdown), html)
})

test('a very long document converts exactly and in reasonable time', () => {
  const sections: string[] = []
  for (let index = 0; index < 1500; index += 1) {
    sections.push(`<h2>Section ${index}</h2><p>Paragraph ${index} with <strong>bold</strong>, <em>italic</em> and a `
      + `<a href="https://example.com/${index}">link</a>.</p><ul><li><p>item ${index}</p><ul><li><p>nested</p></li>`
      + '</ul></li></ul>')
  }
  const html = sections.join('')
  const started = Date.now()
  const rendition = documentRendition(html)
  assert.equal(rendition.fidelity, 'exact')
  assert.ok(rendition.byteLength > 100_000)
  assert.ok(Date.now() - started < 20_000, `took ${Date.now() - started} ms`)
  const nested = (depth: number) => `${'<ul><li><p>level</p>'.repeat(depth)}${'</li></ul>'.repeat(depth)}`
  assert.equal(documentFidelity(nested(40)), 'exact')
  // markdown-it stops nesting at 100 tokens (49 list levels); deeper is reported, never cut silently.
  assert.equal(documentFidelity(nested(60)), 'lossy')
})

test('file passthrough metadata and streamed digests', async () => {
  assert.deepEqual(fileRenditionMetadata({
    attachment: { filename: 'Quarterly Report.PDF', mime: 'application/pdf', sizeBytes: 1234n },
    sourceContentHash: null,
  }), { byteLength: 1234, extension: 'pdf', markdown: false, mime: 'application/pdf', sha256: null })
  assert.deepEqual(fileRenditionMetadata({
    attachment: { filename: 'notes.md', mime: 'text/markdown', sizeBytes: 5 },
    sourceContentHash: sha256('hello'),
  }), { byteLength: 5, extension: 'md', markdown: true, mime: 'text/markdown', sha256: sha256('hello') })
  assert.equal(fileRenditionMetadata({
    attachment: { filename: 'Makefile', mime: 'text/plain', sizeBytes: 0 }, sourceContentHash: null,
  }).extension, null)
  const bytes = Buffer.from('two chunks of bytes')
  assert.deepEqual(await digestStream(Readable.from([bytes.subarray(0, 4), bytes.subarray(4)])),
    { byteLength: bytes.length, sha256: sha256(bytes) })
  assert.deepEqual(await digestStream(Readable.from([])), { byteLength: 0, sha256: EMPTY_SHA256 })
})

/** A one-row workbook: `values[0]` in A1, `values[1]` in B1, … */
const workbookWith = (values: string[]) => {
  const workbook = createEmptyWorkbook('Sheet1')
  values.forEach((value, index) => workbook.model.setUserInput(0, 1, index + 1, value))
  workbook.model.evaluate()
  return workbook
}

test('spreadsheet renditions: identical heads hash alike, a changed cell does not', async () => {
  const modifiedAt = new Date('2026-11-03T09:00:00.000Z')
  const workbook = workbookWith(['1', '=A1*2'])
  const first = exportXlsxBytes(workbook)
  // The engine stamps the wall clock into the archive; let it move.
  await sleep(1100)
  workbook.native.setSelectedCell(4, 3)
  const second = exportXlsxBytes(workbook)
  assert.notEqual(sha256(first), sha256(second), 'raw exports differ (timestamps, selection)')

  const canonicalFirst = await canonicalXlsx(first, modifiedAt)
  const canonicalSecond = await canonicalXlsx(second, modifiedAt)
  assert.equal(sha256(canonicalFirst), sha256(canonicalSecond))

  const changed = await canonicalXlsx(exportXlsxBytes(workbookWith(['2', '=A1*2'])), modifiedAt)
  assert.notEqual(sha256(changed), sha256(canonicalFirst))

  const later = await canonicalXlsx(first, new Date('2026-11-04T09:00:00.000Z'))
  assert.notEqual(sha256(later), sha256(canonicalFirst), 'modifiedAt is part of the file')

  // The canonical archive is still a workbook the engine reads back.
  enableXlsxParsing()
  const reopened = importXlsxBytes(canonicalFirst)
  assert.equal(reopened.model.formattedValue(0, 1, 1), '1')
  assert.equal(reopened.model.formattedValue(0, 1, 2), '2')
  const zip = await JSZip.loadAsync(canonicalFirst)
  const core = await zip.file('docProps/core.xml')?.async('string')
  assert.match(core ?? '', /<dcterms:modified[^>]*>2026-11-03T09:00:00Z<\/dcterms:modified>/)
  for (const entry of Object.values(zip.files)) {
    assert.equal(entry.date.getUTCFullYear(), 1980, entry.name)
  }
})
