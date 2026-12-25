import assert from 'node:assert/strict'
import { test } from 'node:test'

import { encodeForm, HostBlob, HostFile, HostFileReader, HostFormData } from './files'

test('a file keeps its bytes, name and type', async () => {
  const source = new Uint8Array([1, 2, 3, 4])
  const file = new HostFile([source], 'receipt.png', { type: 'image/PNG' })
  source.fill(9)
  assert.equal(file.type, 'image/png')
  assert.equal(file.size, 4)
  assert.deepEqual([...new Uint8Array(await file.arrayBuffer())], [1, 2, 3, 4])
  assert.deepEqual([...new Uint8Array(await file.slice(1, 3).arrayBuffer())], [2, 3])
  assert.equal(await new HostBlob(['Účet ', new HostBlob(['č. 1'])]).text(), 'Účet č. 1')
})

test('a reader returns the data URL the upload code splits', async () => {
  const reader = new HostFileReader()
  const result = await new Promise(resolve => {
    reader.onload = () => resolve(reader.result)
    reader.readAsDataURL(new HostFile(['hi'], 'a.txt', { type: 'text/plain' }))
  })
  assert.equal(result, 'data:text/plain;base64,aGk=')
})

test('an aborted reader stays silent', async () => {
  const reader = new HostFileReader()
  let loaded = false
  let aborted = false
  reader.onload = () => { loaded = true }
  reader.onabort = () => { aborted = true }
  reader.readAsText(new HostBlob(['hi']))
  reader.abort()
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.deepEqual({ aborted, loaded, result: reader.result }, { aborted: true, loaded: false, result: null })
})

test('a form is the multipart body Node reads back', async () => {
  const form = new HostFormData()
  form.append('purpose', 'účtenka')
  form.append('file', new HostFile([new Uint8Array([0, 13, 10, 255])], 'a "b".png', { type: 'image/png' }))
  const { bytes, contentType } = encodeForm(form)
  const answer = new Response(new Uint8Array(bytes), { headers: { 'content-type': contentType } })
  // React Native's own FormData type, which wins in this package, cannot be read.
  const read = await answer.formData() as unknown as { get(name: string): unknown }
  assert.equal(read.get('purpose'), 'účtenka')
  const file = read.get('file')
  assert.ok(file instanceof File)
  assert.equal(file.type, 'image/png')
  assert.deepEqual([...new Uint8Array(await file.arrayBuffer())], [0, 13, 10, 255])
})
