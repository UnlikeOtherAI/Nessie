import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createPartialJsonItemScanner } from '../partial-json-operations.js'

const scan = (json: string) => {
  const scanner = createPartialJsonItemScanner('operations')
  for (const char of json) scanner.push(char)
  return scanner
}

test('each item grows field by field while the call is still being written', () => {
  const scanner = scan('{"pageId":"p1","revision":3,"operations":[{"type":"write_file","path":"content/a.yaml","content":"one\\ntw')
  assert.equal(scanner.fields().pageId, 'p1')
  assert.deepEqual(scanner.items(), [{
    type: { text: 'write_file', complete: true },
    path: { text: 'content/a.yaml', complete: true },
    content: { text: 'one\ntw', complete: false },
  }])
  for (const char of 'o"},{"type":"delete_file","path":"content/b.yaml"}]}') scanner.push(char)
  assert.deepEqual(scanner.items()[0]!.content, { text: 'one\ntwo', complete: true })
  assert.equal(scanner.items()[1]!.path?.text, 'content/b.yaml')
  assert.equal(scanner.error(), null)
})

test('half an escape is held back until it says which character it is', () => {
  const scanner = scan('{"operations":[{"content":"P\\u0159')
  assert.equal(scanner.items()[0]!.content?.text, 'Př')
  assert.equal(scan('{"operations":[{"content":"P\\u01').items()[0]!.content?.text, 'P')
  assert.equal(scan('{"operations":[{"content":"\\ud83c').items()[0]!.content?.text, '')
})

test('a field named twice in one item stops the scan, because the parser keeps the other one', () => {
  assert.match(scan('{"operations":[{"path":"a","path":"b"').error() ?? '', /Duplicate "path"/)
  assert.equal(scan('{"operations":[{"path":"a"},{"path":"b"').error(), null)
})

test('other arrays and deeper objects are not items', () => {
  assert.deepEqual(scan('{"other":[{"path":"a"}],"operations":[{"deep":{"path":"b"},"path":"c"}]}').items()
    .map((item) => item.path?.text), ['c'])
})
