import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { isAbsolute, relative, resolve } from 'node:path'
import { gzipSync } from 'node:zlib'
import { parseArgs } from 'node:util'
import { REPO_ROOT } from '../navigation/lib/config.mjs'

const { values } = parseArgs({ options: { evidence: { type: 'string' }, revision: { type: 'string' } } })
assert.ok(values.evidence && isAbsolute(values.evidence), '--evidence needs an absolute durable directory')
assert.ok(relative(REPO_ROOT, values.evidence).startsWith('..'), 'Evidence must live outside this worktree')
const dist = resolve(REPO_ROOT, 'admin/dist')
const assets = []
const visit = async (directory) => {
  for (const file of await readdir(directory, { withFileTypes: true })) {
    const path = resolve(directory, file.name)
    if (file.isDirectory()) await visit(path)
    else if (/\.(?:js|css)$/.test(file.name)) {
      const body = await readFile(path)
      assets.push({ path: relative(dist, path).replaceAll('\\', '/'), decodedBytes: body.byteLength,
        gzipBytes: gzipSync(body, { level: 9 }).byteLength,
        sha256: createHash('sha256').update(body).digest('hex') })
    }
  }
}
await visit(dist)
const html = await readFile(resolve(dist, 'index.html'), 'utf8')
const entryPaths = [...html.matchAll(/(?:src|href)="([^"]+\.(?:js|css))"/g)].map((match) => match[1])
const revision = values.revision ?? execFileSync('git', ['rev-parse', 'HEAD'],
  { cwd: REPO_ROOT, encoding: 'utf8', windowsHide: true }).trim()
const report = { schemaVersion: 1, productRevision: revision, buildMode: 'production',
  method: 'On-disk JS/CSS bytes and deterministic gzip level 9; all chunks are not startup transfer.',
  htmlEntries: entryPaths, assets, totalDecodedBytes: assets.reduce((sum, asset) => sum + asset.decodedBytes, 0),
  totalGzipBytes: assets.reduce((sum, asset) => sum + asset.gzipBytes, 0),
  note: 'Use browser requestRecords for the entry and chunks actually requested before readiness. Gzip is a reproducible estimate, not the preview server wire encoding.' }
await mkdir(values.evidence, { recursive: true })
await writeFile(resolve(values.evidence, 'bundle.json'), `${JSON.stringify(report, null, 2)}\n`)
console.log(`interface-performance: bundle evidence ${values.evidence}`)
