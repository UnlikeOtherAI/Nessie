/**
 * Lossless container-level metadata stripping for JPEG, PNG, and WebP without
 * decoding pixels. Used when an image exceeds Sharp's raster decompression
 * budget (e.g. 48–200 MP phone photographs or >64-frame animations) so privacy
 * stripping of EXIF/GPS/XMP/IPTC/text metadata never fails open while keeping
 * memory strictly O(fileSize).
 */

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const PNG_STRIPPED_CHUNKS = new Set(['eXIf', 'tEXt', 'zTXt', 'iTXt', 'tIME'])
const WEBP_STRIPPED_CHUNKS = new Set(['EXIF', 'XMP '])

const stripJpegContainerMetadata = (bytes: Buffer): Buffer | null => {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null
  const out: Buffer[] = [bytes.subarray(0, 2)]
  let offset = 2
  while (offset < bytes.length) {
    if (bytes[offset] !== 0xff) return null
    while (offset < bytes.length && bytes[offset] === 0xff) offset += 1
    if (offset >= bytes.length) break
    const marker = bytes[offset]!
    offset += 1

    // Standalone markers (no 2-byte length field).
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      out.push(Buffer.from([0xff, marker]))
      continue
    }
    if (marker === 0xd9) {
      out.push(Buffer.from([0xff, 0xd9]))
      return Buffer.concat(out)
    }
    if (offset + 2 > bytes.length) return null
    const length = bytes.readUInt16BE(offset)
    if (length < 2 || offset + length > bytes.length) return null

    // SOS (Start of Scan): copy marker + header + remaining entropy scan data verbatim.
    if (marker === 0xda) {
      out.push(Buffer.from([0xff, marker]), bytes.subarray(offset))
      return Buffer.concat(out)
    }

    // Drop APP1 (EXIF/GPS/XMP), APP13 (IPTC/Photoshop), and COM (comments).
    // Preserve APP0 (JFIF), APP2 (ICC profile), APP14 (Adobe color transform), etc.
    const shouldDrop = marker === 0xe1 || marker === 0xed || marker === 0xfe
    if (!shouldDrop) {
      out.push(Buffer.from([0xff, marker]), bytes.subarray(offset, offset + length))
    }
    offset += length
  }
  return Buffer.concat(out)
}

const stripPngContainerMetadata = (bytes: Buffer): Buffer | null => {
  if (bytes.length < 16 || !bytes.subarray(0, 8).equals(PNG_SIGNATURE)) return null
  const out: Buffer[] = [PNG_SIGNATURE]
  let offset = 8
  let sawIend = false
  while (offset + 12 <= bytes.length) {
    const length = bytes.readUInt32BE(offset)
    const chunkTotal = 12 + length
    if (offset + chunkTotal > bytes.length) return null
    const type = bytes.toString('ascii', offset + 4, offset + 8)
    if (!PNG_STRIPPED_CHUNKS.has(type)) {
      out.push(bytes.subarray(offset, offset + chunkTotal))
    }
    offset += chunkTotal
    if (type === 'IEND') {
      sawIend = true
      break
    }
  }
  return sawIend ? Buffer.concat(out) : null
}

const stripWebpContainerMetadata = (bytes: Buffer): Buffer | null => {
  if (
    bytes.length < 16
    || bytes.toString('ascii', 0, 4) !== 'RIFF'
    || bytes.toString('ascii', 8, 12) !== 'WEBP'
  ) {
    return null
  }
  const riffEnd = Math.min(bytes.length, 8 + bytes.readUInt32LE(4))
  if (riffEnd < 12) return null

  const chunks: Buffer[] = []
  let payloadSize = 4 // 'WEBP'
  let offset = 12
  while (offset + 8 <= riffEnd) {
    const fourCC = bytes.toString('ascii', offset, offset + 4)
    const size = bytes.readUInt32LE(offset + 4)
    const padded = size + (size & 1)
    if (offset + 8 + padded > riffEnd) return null
    if (!WEBP_STRIPPED_CHUNKS.has(fourCC)) {
      if (fourCC === 'VP8X' && size >= 10) {
        const copy = Buffer.from(bytes.subarray(offset, offset + 8 + padded))
        // Clear EXIF (bit 3 = 0x08) and XMP (bit 2 = 0x04) feature flags in VP8X.
        copy[8] = (copy[8] ?? 0) & ~0x0c
        chunks.push(copy)
      } else {
        chunks.push(bytes.subarray(offset, offset + 8 + padded))
      }
      payloadSize += 8 + padded
    }
    offset += 8 + padded
  }

  const header = Buffer.alloc(12)
  header.write('RIFF', 0, 'ascii')
  header.writeUInt32LE(payloadSize, 4)
  header.write('WEBP', 8, 'ascii')
  return Buffer.concat([header, ...chunks])
}

/**
 * Strip EXIF/GPS/XMP/IPTC/text metadata at the container layer for JPEG, PNG,
 * and WebP without decoding pixels. Returns `null` when bytes are not a valid
 * supported container.
 */
export const stripImageContainerMetadata = (bytes: Buffer): Buffer | null =>
  stripJpegContainerMetadata(bytes)
  ?? stripPngContainerMetadata(bytes)
  ?? stripWebpContainerMetadata(bytes)
