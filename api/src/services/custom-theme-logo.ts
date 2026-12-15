import { PNG } from 'pngjs'
import { crc32, inflateSync } from 'node:zlib'
import { CUSTOM_THEME_LOGO_MAX_BYTES, type CustomThemeLogo } from '@nessie/schemas'

export class ThemeLogoError extends Error {}
const invalid = () => new ThemeLogoError('Each logo must be a valid static PNG.')
const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])

/** Bound decoded pixels before decoding; re-encode only pixels, retaining no authored metadata. */
export const readThemeLogo = (bytes: Buffer): CustomThemeLogo => {
  if (bytes.length > CUSTOM_THEME_LOGO_MAX_BYTES) throw new ThemeLogoError('Each logo must be at most 32 KiB.')
  if (bytes.length < 33 || !bytes.subarray(0, 8).equals(signature)
    || bytes.readUInt32BE(8) !== 13 || bytes.toString('ascii', 12, 16) !== 'IHDR') throw invalid()
  const width = bytes.readUInt32BE(16), height = bytes.readUInt32BE(20)
  if (!width || !height || width > 1024 || height > 256) {
    throw new ThemeLogoError('Each logo must be between 1 and 1024 pixels wide and 1 and 256 pixels high.')
  }
  let offset = 8, ended = false
  const compressed: Buffer[] = []
  while (offset + 12 <= bytes.length) {
    const length = bytes.readUInt32BE(offset), type = bytes.toString('ascii', offset + 4, offset + 8)
    if (length > bytes.length - offset - 12 || ['acTL', 'fcTL', 'fdAT'].includes(type)) throw invalid()
    if (crc32(bytes.subarray(offset + 4, offset + 8 + length)) !== bytes.readUInt32BE(offset + 8 + length)) {
      throw invalid()
    }
    if (type === 'IHDR' && offset !== 8) throw invalid()
    if (type === 'IDAT') compressed.push(bytes.subarray(offset + 8, offset + 8 + length))
    offset += length + 12
    if (type === 'IEND') { ended = length === 0 && offset === bytes.length; break }
  }
  if (!ended) throw invalid()
  try {
    // pngjs uses an unbounded inflate for Adam7 images. Prove its output bound first,
    // allowing at most 16-bit RGBA pixels and all seven passes' filter bytes.
    inflateSync(Buffer.concat(compressed), { maxOutputLength: width * height * 8 + height * 8 + 8 })
    const png = PNG.sync.read(bytes, { checkCRC: true })
    png.gamma = 0
    const canonical = PNG.sync.write(png, { colorType: 6, inputColorType: 6, deflateLevel: 9 })
    if (canonical.length > CUSTOM_THEME_LOGO_MAX_BYTES) {
      throw new ThemeLogoError('The decoded logo must compress to at most 32 KiB. Use a smaller image.')
    }
    return { data: canonical.toString('base64'), width: png.width, height: png.height }
  } catch (error) { if (error instanceof ThemeLogoError) throw error; throw invalid() }
}
