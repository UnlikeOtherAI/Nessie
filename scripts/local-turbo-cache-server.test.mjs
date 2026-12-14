import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createLocalTurboCacheServer } from './local-turbo-cache-server.mjs'

test('local Turbo cache server serves existing NVMe artifacts, writes new ones atomically, and enforces bearer auth', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'local-turbo-cache-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))

  const existingHash = '0123456789abcdef'
  const existingBytes = Buffer.from('zstd-artifact-payload')
  writeFileSync(join(dir, `${existingHash}.tar.zst`), existingBytes)
  writeFileSync(join(dir, `${existingHash}-meta.json`), JSON.stringify({ hash: existingHash, duration: 4210 }))

  const srv = createLocalTurboCacheServer({ cacheDir: dir, token: 'secret-token' })
  const { url } = await srv.start()
  t.after(() => srv.stop())

  // Unauthorized requests are rejected
  const unauth = await fetch(`${url}/v8/artifacts/status`)
  assert.equal(unauth.status, 401)

  const headers = { authorization: 'Bearer secret-token' }
  const statusRes = await fetch(`${url}/v8/artifacts/status`, { headers })
  assert.equal(statusRes.status, 200)
  assert.deepEqual(await statusRes.json(), { status: 'enabled' })

  // Existing host NVMe artifact is returned with duration header
  const hitRes = await fetch(`${url}/v8/artifacts/${existingHash}`, { headers })
  assert.equal(hitRes.status, 200)
  assert.equal(hitRes.headers.get('x-artifact-duration'), '4210')
  assert.deepEqual(Buffer.from(await hitRes.arrayBuffer()), existingBytes)

  // Missing or invalid hashes return 404 (no path traversal)
  assert.equal((await fetch(`${url}/v8/artifacts/fedcba9876543210`, { headers })).status, 404)
  assert.equal((await fetch(`${url}/v8/artifacts/..%2Fsecret`, { headers })).status, 404)

  // PUT writes <hash>.tar.zst and <hash>-meta.json into the same host NVMe directory
  const newHash = 'abcdef0123456789'
  const putRes = await fetch(`${url}/v8/artifacts/${newHash}`, {
    method: 'PUT',
    headers: { ...headers, 'x-artifact-duration': '987' },
    body: Buffer.from('new-artifact-bytes'),
  })
  assert.equal(putRes.status, 200)
  assert.equal(readFileSync(join(dir, `${newHash}.tar.zst`), 'utf8'), 'new-artifact-bytes')
  assert.deepEqual(JSON.parse(readFileSync(join(dir, `${newHash}-meta.json`), 'utf8')), { hash: newHash, duration: 987 })

  const headRes = await fetch(`${url}/v8/artifacts/${newHash}`, { method: 'HEAD', headers })
  assert.equal(headRes.status, 200)
  assert.equal(headRes.headers.get('x-artifact-duration'), '987')
})
