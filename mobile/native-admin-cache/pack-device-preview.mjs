import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { gzipSync } from 'node:zlib'

const digest = bytes => createHash('sha256').update(bytes).digest('hex')
const types = { js: 'text/javascript', mjs: 'text/javascript', css: 'text/css', html: 'text/html',
  woff2: 'font/woff2', wasm: 'application/wasm', webmanifest: 'application/manifest+json',
  png: 'image/png', webp: 'image/webp', jpg: 'image/jpeg', svg: 'image/svg+xml', ico: 'image/x-icon', txt: 'text/plain' }

// The direct-device build uses exactly the static files in the release manifest.
export async function packDevicePreview(root, output) {
  const pointer = JSON.parse(await readFile(join(root, '.nessie-native-admin-version.json'), 'utf8'))
  if (pointer.schema !== 1 || !/^[a-f0-9]{64}$/.test(pointer.version)) throw new Error('Invalid preview release')
  const archive = join(root, '.nessie-native-admin')
  const raw = await readFile(join(archive, 'manifests', pointer.version + '.json'))
  if (digest(raw) !== pointer.manifestSha256) throw new Error('Preview manifest hash mismatch')
  const manifest = JSON.parse(raw)
  if (manifest.schema !== 1 || manifest.version !== pointer.version || !Array.isArray(manifest.files)
    || !manifest.files.some(file => file.url === '/index.html')) throw new Error('Invalid preview manifest')
  const index = [], chunks = []
  let offset = 0
  for (const file of manifest.files) {
    if (!/^[a-f0-9]{64}$/.test(file.sha256) || !/^\/[\w./-]+$/.test(file.url)
      || file.url.includes('..') || file.url.startsWith('//') || file.url.startsWith('/api/')) {
      throw new Error('Invalid preview resource')
    }
    const ext = extname(file.url)
    const bytes = await readFile(join(archive, 'objects', file.sha256 + (ext || '.bin')))
    if (bytes.length !== file.bytes || digest(bytes) !== file.sha256) throw new Error('Preview resource hash mismatch')
    index.push([file.url, types[ext.slice(1)] ?? 'application/octet-stream', offset, bytes.length])
    chunks.push(bytes)
    offset += bytes.length
    if (offset > 256 * 1024 * 1024) throw new Error('Preview release exceeds cache limit')
  }
  const header = Buffer.from(JSON.stringify(index))
  const size = Buffer.alloc(4)
  size.writeUInt32BE(header.length)
  const packed = gzipSync(Buffer.concat([size, header, ...chunks]))
  await writeFile(output, packed)
  return { size: packed.length, sha256: digest(packed) }
}
