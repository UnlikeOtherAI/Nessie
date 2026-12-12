// Rebuild the Dictation app icons from its editable mark, in Nessie's icon grid.
// Run from the repository root: node native/dictation/scripts/generate-icons.mjs
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import sharp from 'sharp'

const root = new URL('../../../', import.meta.url)
const directory = new URL('assets/dictation/', root)
const mark = await readFile(new URL('assets/logo/nessie-dictation-mark.svg', root), 'utf8')
const adminAssets = new URL('admin/src/components/primitives/assets/', root)
await mkdir(adminAssets, { recursive: true })
await writeFile(new URL('nessie-dictation.svg', adminAssets), mark)
const body = mark.replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '')
const artwork = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024">
  <rect x="100" y="100" width="824" height="824" rx="185" fill="#07152C"/>
  <svg x="242" y="242" width="540" height="540" viewBox="0 0 640 640">${body}</svg>
</svg>`
const render = size => sharp(Buffer.from(artwork)).resize(size, size).png().toBuffer()
await mkdir(directory, { recursive: true })
await writeFile(new URL('icon.svg', directory), artwork)
await writeFile(new URL('icon.png', directory), await render(1024))

const sizes = [16, 32, 48, 64, 128, 256]
const images = await Promise.all(sizes.map(render))
const ico = Buffer.alloc(6 + 16 * sizes.length)
ico.writeUInt16LE(1, 2)
ico.writeUInt16LE(sizes.length, 4)
let offset = ico.length
sizes.forEach((size, index) => {
  const entry = 6 + index * 16
  ico[entry] = ico[entry + 1] = size === 256 ? 0 : size
  ico.writeUInt16LE(1, entry + 4)
  ico.writeUInt16LE(32, entry + 6)
  ico.writeUInt32LE(images[index].length, entry + 8)
  ico.writeUInt32LE(offset, entry + 12)
  offset += images[index].length
})
await writeFile(new URL('icon.ico', directory), Buffer.concat([ico, ...images]))

const chunks = await Promise.all(Object.entries({ icp4: 16, icp5: 32, icp6: 64, ic07: 128,
  ic08: 256, ic09: 512, ic10: 1024 }).map(async ([type, size]) => {
  const image = await render(size)
  const header = Buffer.alloc(8)
  header.write(type)
  header.writeUInt32BE(image.length + 8, 4)
  return Buffer.concat([header, image])
}))
const header = Buffer.alloc(8)
header.write('icns')
header.writeUInt32BE(8 + chunks.reduce((sum, chunk) => sum + chunk.length, 0), 4)
await writeFile(new URL('icon.icns', directory), Buffer.concat([header, ...chunks]))
