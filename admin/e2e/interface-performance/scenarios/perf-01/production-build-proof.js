import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'

const hash = body => createHash('sha256').update(body).digest('hex')

// Verify the actual served entry assets against the normal bundle inventory.
// A supplied Git label alone cannot establish which dist a preview is serving.
export const verifyProductionBuild = async ({ baseURL, manifestPath, revision }) => {
  assert.ok(manifestPath, 'Provide the exact production bundle.json path')
  const manifestBody = await readFile(manifestPath)
  const manifest = JSON.parse(manifestBody.toString('utf8'))
  assert.equal(manifest.productRevision, revision, 'The manifest names the requested product revision')
  assert.equal(manifest.buildMode, 'production')
  const response = await fetch(baseURL)
  assert.equal(response.status, 200)
  const html = await response.text()
  assert.ok(!html.includes('@vite/client'), 'The server must serve a production bundle')
  const entries = [...html.matchAll(/(?:src|href)="([^"]+\.(?:js|css))"/g)].map(match => match[1])
  assert.deepEqual(entries, manifest.htmlEntries, 'The live HTML and saved build have the same entry assets')
  const assets = []
  for (const path of entries) {
    const expected = manifest.assets.find(asset => asset.path === path.replace(/^\//, ''))
    assert.ok(expected, `The build inventory contains ${path}`)
    const asset = await fetch(new URL(path, baseURL))
    assert.equal(asset.status, 200)
    const body = Buffer.from(await asset.arrayBuffer())
    assert.equal(hash(body), expected.sha256, `The served bytes match the built ${path}`)
    assets.push({ path, sha256: expected.sha256, decodedBytes: body.length,
      contentEncoding: asset.headers.get('content-encoding') ?? 'identity' })
  }
  return { productRevision: revision, manifestPath, manifestSha256: hash(manifestBody),
    htmlSha256: hash(html), assets, method: 'Decoded live entry asset hashes match the saved normal-production inventory.' }
}
