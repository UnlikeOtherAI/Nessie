import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const script = fileURLToPath(new URL('./nessie-doc-upload.mjs', import.meta.url))
const space = 'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa'
const parent = 'bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb'
const id = 'cccccccc-cccc-4ccc-accc-cccccccccccc'
const current = 'dddddddd-dddd-4ddd-addd-dddddddddddd'
const saved = 'eeeeeeee-eeee-4eee-aeee-eeeeeeeeeeee'
const folderId = 'ffffffff-ffff-4fff-afff-ffffffffffff'
const base = '/api/knowledge-base'
const path = `${base}/pages/${id}`
const token = 'test-team-token'
const page = (kind, version = current, body = null) => ({
  id, kind, revision: 7, latestVersion: { id: version, body },
})

const fixture = async (t, replies = []) => {
  const dir = await mkdtemp(join(tmpdir(), 'nessie-doc-upload-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const requests = []
  const server = createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const bytes = Buffer.concat(chunks)
    const type = req.headers['content-type']
    let body
    if (type?.startsWith('multipart/form-data')) {
      const form = await new Response(bytes, { headers: { 'content-type': type } }).formData()
      body = []
      for (const [key, value] of form) {
        body.push([key, typeof value === 'string' ? value : {
          name: value.name, type: value.type, text: await value.text(),
        }])
      }
    } else if (bytes.length) {
      body = JSON.parse(bytes)
    }
    requests.push({ method: req.method, url: req.url, headers: req.headers, body })
    const { data, status = 200, error, headers } = replies[requests.length - 1] ?? { status: 500 }
    res.writeHead(status, { 'content-type': 'application/json', ...headers })
    res.end(JSON.stringify({ data, error }))
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise(resolve => server.close(resolve)))
  const url = `http://127.0.0.1:${server.address().port}`

  return {
    requests,
    file: async (name, content) => writeFile(join(dir, name), content),
    run: (args, env = {}) => new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [script, ...args], {
        cwd: dir,
        env: { ...process.env, NESSIE_API_URL: url, NESSIE_ACCESS_TOKEN: token, ...env },
        stdio: ['ignore', 'pipe', 'pipe'],
      })
      let stdout = ''
      let stderr = ''
      child.stdout.setEncoding('utf8').on('data', chunk => { stdout += chunk })
      child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk })
      child.once('error', reject)
      child.once('close', code => resolve({ code, stdout, stderr }))
    }),
  }
}

const receipts = ({ stdout }) => stdout.trim().split('\n').filter(Boolean).map(line => JSON.parse(line))
const updateArgs = ['update', '--page', id, '--base-version', current]

test('uploads HTML, keeps a regular ZIP and imports a wireframe into the requested folder', async t => {
  const { file, requests, run } = await fixture(t, [
    { data: page('file') }, { data: page('file') }, { data: page('package') },
  ])
  await file('design review.html', '<h1>Price £42</h1>')
  await file('attachments.zip', 'zip bytes')
  await file('ERP.wf.zip', 'wireframe bytes')
  const result = await run(['upload', '--space', space, '--parent', parent,
    'design review.html', 'attachments.zip', 'ERP.wf.zip'])
  assert.equal(result.code, 0, result.stderr)
  assert.deepEqual(requests.map(({ url }) => url), [
    `${base}/spaces/${space}/files?parentPageId=${parent}`,
    `${base}/spaces/${space}/files?parentPageId=${parent}`,
    `${base}/spaces/${space}/packages/import?parentPageId=${parent}`,
  ])
  assert.deepEqual(requests[0].body, [
    ['file', { name: 'design review.html', type: 'text/html', text: '<h1>Price £42</h1>' }],
  ])
  assert.equal(requests[1].body[0][1].type, 'application/zip')
  assert.equal(requests[2].body[0][1].text, 'wireframe bytes')
  assert.ok(requests.every(({ method, headers }) => method === 'POST' && headers.authorization === `Bearer ${token}`))
  assert.deepEqual(receipts(result).map(({ action }) => action), ['uploaded', 'uploaded', 'uploaded'])
})

test('extracts only an ordinary ZIP and reports the saved upload before an extraction failure', async t => {
  const extractionPath = `${path}/versions/${current}/unarchive`
  const { file, requests, run } = await fixture(t, [
    { data: page('package') }, { data: page('file') },
    { status: 409, error: { code: 'ARCHIVE_FOLDER_EXISTS', message: 'A sibling exists' } },
    { data: { folderId } },
  ])
  await file('ERP.wf.zip', 'wireframe bytes')
  await file('media.zip', 'zip bytes')
  const result = await run(['upload', '--space', space, '--zip', 'extract', 'ERP.wf.zip', 'media.zip'])
  assert.equal(result.code, 1)
  assert.match(result.stderr, /ARCHIVE_FOLDER_EXISTS/)
  assert.deepEqual(receipts(result).at(-1), { action: 'uploaded', file: 'media.zip', pageId: id, versionId: current })
  const retry = await run(['extract', '--page', id, '--base-version', current])
  assert.equal(retry.code, 0, retry.stderr)
  assert.deepEqual(requests.map(({ url }) => url), [
    `${base}/spaces/${space}/packages/import`, `${base}/spaces/${space}/files`, extractionPath, extractionPath,
  ])
  assert.deepEqual(receipts(retry), [{ action: 'extracted', pageId: id, versionId: current, folderId }])
})

test('updates a file with its observed version and publishes only the returned version', async t => {
  const { file, requests, run } = await fixture(t, [
    { data: page('file') }, { data: { id: saved, pageId: id } },
    { status: 403, error: { code: 'POLICY_DENIED' } }, { data: { id, publishedVersionId: saved } },
  ])
  await file('document.html', '<p>Updated</p>')
  const result = await run([...updateArgs, '--publish', 'document.html'])
  assert.equal(result.code, 1)
  assert.match(result.stderr, /POLICY_DENIED/)
  assert.deepEqual(requests[1].body, [
    ['baseVersionId', current],
    ['file', { name: 'document.html', type: 'text/html', text: '<p>Updated</p>' }],
  ])
  const retry = await run(['publish', '--page', id, '--base-version', saved])
  assert.equal(retry.code, 0, retry.stderr)
  assert.deepEqual(requests.map(({ url }) => url), [`${path}/head`, `${path}/file-version`, `${path}/publish`, `${path}/publish`])
  assert.deepEqual(requests[2].body, { expectedVersionId: saved })
  assert.deepEqual(receipts(result), [{ action: 'updated', file: 'document.html', pageId: id, versionId: saved }])
  assert.deepEqual(receipts(retry), [{ action: 'published', pageId: id, versionId: saved }])
})

test('saves native Markdown with If-Match and replaces a wireframe ZIP with its observed revision', async t => {
  const { file, requests, run } = await fixture(t, [
    { data: page('document') }, { data: page('document', saved) },
    { data: page('package') }, { data: { pageId: id, versionId: saved, revision: 8 } },
    { data: { id, publishedVersionId: saved } },
  ])
  await file('notes.md', '# Updated notes')
  await file('ERP.wf.zip', 'updated wireframe')
  const markdown = await run([...updateArgs, 'notes.md'])
  assert.equal(markdown.code, 0, markdown.stderr)
  assert.equal(requests[1].method, 'PATCH')
  assert.equal(requests[1].headers['if-match'], '7')
  assert.deepEqual(requests[1].body, { body: '# Updated notes', version: true })
  const wireframe = await run([...updateArgs, '--publish', 'ERP.wf.zip'])
  assert.equal(wireframe.code, 0, wireframe.stderr)
  assert.equal(requests[3].method, 'PUT')
  assert.equal(requests[3].url, `${path}/package?revision=7`)
  assert.deepEqual(requests[3].body, [
    ['file', { name: 'ERP.wf.zip', type: 'application/zip', text: 'updated wireframe' }],
  ])
  assert.deepEqual(receipts(wireframe).map(({ action, versionId }) => [action, versionId]), [
    ['updated', saved], ['published', saved],
  ])
})

test('updates a single logical wireframe file and refuses a stale local base before writing', async t => {
  const target = 'content/pages/home.yaml'
  const body = JSON.stringify({ files: { [target]: 'route: /' } })
  const { file, requests, run } = await fixture(t, [
    { data: page('package', saved, body) },
    { data: page('package', current, body) }, { data: page('package', saved) },
  ])
  await file('home.yaml', 'route: /home')
  const args = [...updateArgs, '--package-path', target, 'home.yaml']
  const stale = await run(args)
  assert.equal(stale.code, 1)
  assert.match(stale.stderr, /page has changed/)
  assert.equal(requests.length, 1)
  const update = await run(args)
  assert.equal(update.code, 0, update.stderr)
  assert.equal(requests[2].url, `${path}/package`)
  assert.deepEqual(requests[2].body, {
    revision: 7, operations: [{ type: 'edit_file', path: target, find: 'route: /', replace: 'route: /home' }],
  })
})

test('preflights missing inputs and refuses a redirect with the selected-team token', async t => {
  const { file, requests, run } = await fixture(t, [{ status: 307, headers: { location: '/other' } }])
  await file('notes.md', '# Note')
  const missing = await run(['upload', '--space', space, 'notes.md', 'missing.md'])
  assert.equal(missing.code, 1)
  assert.deepEqual(requests, [])
  const redirect = await run(['upload', '--space', space, 'notes.md'])
  assert.equal(redirect.code, 1)
  assert.equal(requests.length, 1)
  assert.doesNotMatch(redirect.stderr, new RegExp(token))
})
