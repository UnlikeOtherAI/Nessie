import { inflateSync } from 'node:zlib'

/**
 * How far two screenshots are apart, pixel by pixel.
 *
 * Two loads of the same page are not byte-identical: a rounded corner or a
 * glyph's edge can land a level or two differently depending on how the
 * compositor tiled the frame. So a comparison that means "nothing moved"
 * counts the pixels that differ and how far, rather than comparing bytes — a
 * row of text that moved by one pixel changes thousands of pixels by a hundred
 * levels, where raster noise changes a few dozen by a few.
 *
 * Reads what a browser writes: 8-bit RGB or RGBA, not interlaced.
 */

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

const paeth = (left, up, upLeft) => {
  const estimate = left + up - upLeft
  const toLeft = Math.abs(estimate - left)
  const toUp = Math.abs(estimate - up)
  const toUpLeft = Math.abs(estimate - upLeft)
  if (toLeft <= toUp && toLeft <= toUpLeft) return left
  return toUp <= toUpLeft ? up : upLeft
}

/** A PNG's pixels as rows of bytes, with its size and bytes per pixel. */
export const decodePng = (file) => {
  if (!file.subarray(0, 8).equals(SIGNATURE)) throw new Error('Not a PNG.')
  let width = 0
  let height = 0
  let bytesPerPixel = 0
  const data = []
  for (let offset = 8; offset < file.length;) {
    const length = file.readUInt32BE(offset)
    const type = file.toString('latin1', offset + 4, offset + 8)
    const body = file.subarray(offset + 8, offset + 8 + length)
    if (type === 'IHDR') {
      width = body.readUInt32BE(0)
      height = body.readUInt32BE(4)
      const colourType = body[9]
      if (body[8] !== 8 || (colourType !== 2 && colourType !== 6) || body[12] !== 0) {
        throw new Error('Only 8-bit RGB or RGBA, not interlaced, is read.')
      }
      bytesPerPixel = colourType === 2 ? 3 : 4
    } else if (type === 'IDAT') data.push(body)
    offset += 12 + length
  }
  const raw = inflateSync(Buffer.concat(data))
  const stride = width * bytesPerPixel
  const rows = []
  let previous = Buffer.alloc(stride)
  for (let row = 0; row < height; row += 1) {
    const start = row * (stride + 1)
    const filter = raw[start]
    const line = Buffer.from(raw.subarray(start + 1, start + 1 + stride))
    for (let index = 0; index < stride; index += 1) {
      const left = index >= bytesPerPixel ? line[index - bytesPerPixel] : 0
      const up = previous[index]
      const upLeft = index >= bytesPerPixel ? previous[index - bytesPerPixel] : 0
      const predicted = filter === 1 ? left
        : filter === 2 ? up
          : filter === 3 ? (left + up) >> 1
            : filter === 4 ? paeth(left, up, upLeft) : 0
      line[index] = (line[index] + predicted) & 0xff
    }
    rows.push(line)
    previous = line
  }
  return { bytesPerPixel, height, rows, width }
}

/**
 * The pixels that differ between two pictures of the same size: how many, how
 * many of those differ strongly (by more than `STRONG_DISTANCE` levels in a
 * channel), and the largest difference. `sameSize` false means they cannot be
 * compared at all.
 */
export const STRONG_DISTANCE = 64

export const diffPng = (before, after) => {
  const left = decodePng(before)
  const right = decodePng(after)
  if (left.width !== right.width || left.height !== right.height) {
    const all = left.width * left.height
    return { differing: all, largest: 255, sameSize: false, strong: all, total: all }
  }
  let differing = 0
  let strong = 0
  let largest = 0
  for (let row = 0; row < left.height; row += 1) {
    const one = left.rows[row]
    const other = right.rows[row]
    for (let column = 0; column < left.width; column += 1) {
      let distance = 0
      for (let channel = 0; channel < 3; channel += 1) {
        distance = Math.max(distance, Math.abs(
          one[column * left.bytesPerPixel + channel] - other[column * right.bytesPerPixel + channel],
        ))
      }
      if (distance > 0) {
        differing += 1
        if (distance > STRONG_DISTANCE) strong += 1
        largest = Math.max(largest, distance)
      }
    }
  }
  return { differing, largest, sameSize: true, strong, total: left.width * left.height }
}
