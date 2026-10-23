import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
const directory = process.env.NESSIE_HEADER_EVIDENCE_DIR
assert.ok(directory && path.isAbsolute(directory), 'Set an absolute external NESSIE_HEADER_EVIDENCE_DIR')
const root = path.resolve(directory)
const relative = path.relative(repoRoot, root)
assert.ok(relative.startsWith('..') && !path.isAbsolute(relative), 'Evidence must live outside the checkout')
const names = (await readdir(path.join(root, 'before'))).filter(name => name.endsWith('.png')).sort()
assert.equal(names.length, 67, 'Expected the documented 67 native states')
const provenanceBytes = await readFile(path.join(root, 'source-provenance.json'))
const provenance = JSON.parse(provenanceBytes.toString())
const pairs = []
for (const name of names) {
  const scenario = name.replace(/-(closed|more)\.png$/, '')
  const descriptors = []
  const images = []
  for (const phase of ['before', 'after']) {
    const imagePath = path.join(root, phase, name)
    const bytes = await readFile(imagePath)
    assert.equal(bytes.subarray(1, 4).toString(), 'PNG')
    images.push({ path: imagePath, sha256: createHash('sha256').update(bytes).digest('hex'),
      width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) })
    const descriptor = JSON.parse(await readFile(path.join(root, phase, `${scenario}-descriptor.json`), 'utf8'))
    assert.ok(descriptor.descriptor, `${phase} ${scenario} lacks an actual published descriptor`)
    descriptors.push(descriptor)
  }
  assert.equal(images[0].width, images[1].width, name)
  assert.equal(images[0].height, images[1].height, name)
  assert.deepEqual(descriptors[0].selection, descriptors[1].selection, name)
  const signature = value => ({ path: value.path, title: value.bar?.title,
    actions: value.bar?.items.map(item => item.id), shell: value.shell?.items.map(item => item.id) })
  assert.deepEqual(signature(descriptors[0].descriptor), signature(descriptors[1].descriptor), name)
  const device = name.startsWith('wide-phone') ? 'wide-phone'
    : name.startsWith('tablet-full') ? 'tablet-full'
      : name.startsWith('tablet-compact') ? 'tablet-compact' : 'phone'
  const viewport = provenance.devices[device]
  assert.deepEqual([images[0].width, images[0].height], viewport.pixels, name)
  pairs.push({ viewport, name: name.replace(/\.png$/, ''), scenario, device,
    state: name.endsWith('-more.png') ? 'More open' : 'closed', before: images[0], after: images[1] })
}
await writeFile(path.join(root, 'native-comparison.json'), `${JSON.stringify({ provenance: { path: path.join(root, 'source-provenance.json'),
  sha256: createHash('sha256').update(provenanceBytes).digest('hex') }, pairs }, null, 2)}\n`)
console.log(`Verified ${pairs.length} native screenshot pairs and genuine descriptor signatures`)
