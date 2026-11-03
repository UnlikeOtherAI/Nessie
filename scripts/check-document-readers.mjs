import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { readDocumentInSections } from '../worker/dist/documents/section-reader.js'
import { extractOfficeText } from '../worker/dist/documents/office-text.js'

// Run inside the built backend image: compilation alone cannot catch an
// optional native binding whose glibc/libstdc++ ABI differs from the base image.
const fixtures = [
  ['docx', 'Table value 42'],
  ['pages', 'Hello World from Pages'],
  ['key', 'Hello World from Keynote'],
  ['odt', 'OpenDocument readable paragraph'],
  ['odp', 'OpenDocument slide'],
  ['hwpx', 'HWPX section text'],
]

for (const [extension, expected] of fixtures) {
  const bytes = await readFile(new URL(`../worker/test/fixtures/documents/sample.${extension}`, import.meta.url))
  const text = await extractOfficeText(bytes, `sample.${extension}`, 'application/octet-stream')
  assert.ok(text.includes(expected), `${extension}: expected document content was not extracted`)
  console.log(`Document reader: ${extension} passed`)
}

const numbers = await readFile(new URL('../worker/test/fixtures/documents/sample.numbers', import.meta.url))
const cells = await extractOfficeText(numbers, 'sample.numbers', 'application/vnd.apple.numbers')
assert.match(cells, /^# /)
assert.match(cells, /\d/)
assert.doesNotMatch(cells, /\u0000/)
console.log('Document reader: numbers passed')

const messages = []
await readDocumentInSections({ bytes: await readFile(new URL('../worker/test/fixtures/documents/sample.pages', import.meta.url)),
  filename: 'sample.pages', mime: 'application/vnd.apple.pages', startPage: 0, skipSections: 0 },
async message => { messages.push(message) })
assert.ok(messages.some(message => message.kind === 'sections' && message.sections.some(section =>
  section.text.includes('Hello World from Pages'))))
const { PDFDocument, StandardFonts } = createRequire(new URL('../worker/package.json', import.meta.url))('pdf-lib')
const pdf = await PDFDocument.create()
const font = await pdf.embedFont(StandardFonts.Helvetica)
for (let page = 1; page <= 45; page++) pdf.addPage().drawText(`Page ${page}`, { font })
let finalPage = 0
await readDocumentInSections({ bytes: Buffer.from(await pdf.save()), filename: 'long.pdf',
  mime: 'application/pdf', startPage: 40, skipSections: 0 }, async message => {
  if (message.kind === 'page') { assert.equal(message.ocrBytes, undefined); finalPage = message.page }
})
assert.equal(finalPage, 45)
console.log('Document section readers: Pages and PDF tail passed')
