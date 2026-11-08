import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { basename, resolve } from 'node:path'

const root = process.env.FINANCE_EVIDENCE_DIR
if (!root) throw new Error('Set FINANCE_EVIDENCE_DIR to the transaction-family evidence root')
const before = JSON.parse(await readFile(resolve(root, 'before/results.json'), 'utf8'))
const after = JSON.parse(await readFile(resolve(root, 'after/results.json'), 'utf8'))
assert.equal(before.passed, true)
assert.equal(after.passed, true)
assert.equal(before.source, 'ff358d2662a1e8be94da4d62e81eef4cea519e35')
assert.equal(after.status, '', 'Final captures must exercise clean committed source')
const files = result => new Map([...result.receipts, ...result.flows].flatMap(item => item.images ?? [])
  .map(path => [basename(path), path]))
const baseFiles = files(before), finalFiles = files(after)
assert.deepEqual([...finalFiles.keys()].sort(), [...baseFiles.keys()].sort(), 'Every changed state has an actual-base pair')
const png = async path => {
  const bytes = await readFile(path)
  assert.equal(bytes.subarray(1, 4).toString(), 'PNG')
  return { path, width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20),
    sha256: createHash('sha256').update(bytes).digest('hex'), size: bytes.length }
}
const pairs = []
for (const [name, path] of finalFiles) {
  const actualBase = await png(baseFiles.get(name)), final = await png(path)
  assert.equal(actualBase.width, final.width)
  assert.equal(actualBase.height, final.height)
  pairs.push({ name, before: actualBase, after: final })
}
await writeFile(resolve(root, 'paired-evidence.json'), JSON.stringify({
  base: { revision: before.source, tree: before.tree, adminTree: before.adminTree },
  final: { revision: after.source, tree: after.tree, adminTree: after.adminTree },
  pairs, inspections: { before: before.receipts.length, after: after.receipts.length },
  flows: { before: before.flows.length, after: after.flows.length },
}, null, 2))
console.log(`${pairs.length} paired images; ${after.receipts.length} assigned-page inspections; clean final ${after.source}`)
