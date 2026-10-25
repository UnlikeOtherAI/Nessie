import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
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
