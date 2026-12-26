import { Readable } from 'node:stream'

import sharp from 'sharp'
import { normalizeMimeType } from './download.js'
import { stripImageContainerMetadata } from './strip-image-container-metadata.js'
import { type GeneratedThumbnail, renderImageThumbnail } from './thumbnail.js'

/** Read the display dimensions from the stored raster header. */
export const readRasterDimensions = async (bytes: Buffer): Promise<{ width: number; height: number } | null> => {
  try {
    const { autoOrient, pageHeight } = await sharp(bytes).metadata()
    return autoOrient.width && autoOrient.height
      ? { width: autoOrient.width, height: pageHeight ?? autoOrient.height } : null
  } catch {
    return null
  }
}

/**
 * Privacy stripping for uploaded images, applied at the FileService store
 * chokepoint so every upload route inherits it.
 *
 * What it does for JPEG/PNG/WebP: applies the EXIF orientation to the pixels
 * (so images do not appear rotated after stripping), then re-encodes without
 * EXIF/XMP metadata (GPS, device ids, timestamps) while preserving the ICC
 * color profile. Re-encoding is inherent to orientation normalization; JPEG
 * and WebP are re-encoded at quality 95 to keep the quality loss minimal
 * (PNG is lossless).
 *
 * Bounded memory: uploads may be up to 5 GiB and must never be fully
 * buffered, so only images at or below IMAGE_STRIP_MAX_BYTES are processed.
 * Larger images stream through unchanged (only the first threshold's worth of
 * bytes is ever held, then replayed ahead of the remaining stream). HEIC is
 * not supported by sharp's prebuilt libvips and passes through unchanged, as
 * does anything sharp fails to decode (corrupt or exotic content) — in that
 * case the original bytes are stored untouched rather than failing the
 * upload.
 */

// Only these declared content types are processed; everything else streams
// through untouched.
const STRIPPABLE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp'])
const STRIPPABLE_FORMATS = new Set(['jpeg', 'png', 'webp'])
// Matches thumbnail raster ceiling so pixel bombs never allocate ~1 GiB in API replicas.
const IMAGE_STRIP_MAX_PIXELS = 33_000_000
const IMAGE_STRIP_MAX_ANIMATED_PAGES = 64

// Images above this size are passed through unchanged (see module docstring).
export const IMAGE_STRIP_MAX_BYTES = 50 * 1024 * 1024

export const isStrippableImageMime = (mime: string): boolean => STRIPPABLE_MIMES.has(normalizeMimeType(mime))

export type PreparedImageUpload = {
  body: Readable
  // Final pixel dimensions after orientation normalization, set only when the
  // image was actually re-encoded; null when passed through untouched.
  width: number | null
  height: number | null
  // Small WebP preview derived from the same buffered bytes, so the common
  // case (a chat photo) never needs a second decode or a queued job. Null when
  // the image passed through untouched or the preview could not be produced.
  thumbnail?: GeneratedThumbnail | null
}

export const prepareImageUpload = async (
  body: Readable, mode: 'upload' | 'stored-copy' = 'upload',
): Promise<PreparedImageUpload> => {
  // Buffer until EOF or the threshold. Pull via a manual iterator (never
  // `break` a for-await, which would destroy the source stream) so that on
  // oversize the buffered head can be replayed ahead of the still-open rest
  // of the stream — large uploads keep flowing without being held in memory.
  const iterator = body[Symbol.asyncIterator]()
  const chunks: Buffer[] = []
  let total = 0
  for (;;) {
    const { done, value } = await iterator.next()
    if (done) break
    const buf = Buffer.isBuffer(value) ? value : Buffer.from(value as Uint8Array)
    chunks.push(buf)
    total += buf.length
    if (total > IMAGE_STRIP_MAX_BYTES) {
      const head = Buffer.concat(chunks)
      return {
        body: Readable.from(
          (async function* () {
            yield head
            for (;;) {
              const next = await iterator.next()
              if (next.done) return
              yield next.value as Buffer
            }
          })(),
        ),
        width: null,
        height: null,
      }
    }
  }

  const original = Buffer.concat(chunks)
  // A FileService copy already has canonical stored bytes. Derive its new preview without lossily
  // re-encoding the original again; all ordinary uploads still take the privacy strip below.
  if (mode === 'stored-copy') return {
    body: Readable.from(original), width: null, height: null, thumbnail: await renderImageThumbnail(original),
  }
  try {
    const metadata = await sharp(original, { limitInputPixels: IMAGE_STRIP_MAX_PIXELS }).metadata()
    const format = metadata.format
    if (!format || !STRIPPABLE_FORMATS.has(format)) {
      return { body: Readable.from(original), width: null, height: null }
    }
    const pages = metadata.pages ?? 1
    const frameHeight = metadata.pageHeight ?? metadata.height ?? 0
    const frameWidth = metadata.width ?? 0
    if (
      pages > IMAGE_STRIP_MAX_ANIMATED_PAGES
      || (frameWidth > 0 && frameHeight > 0 && frameWidth * frameHeight * pages > IMAGE_STRIP_MAX_PIXELS)
    ) {
      const stripped = stripImageContainerMetadata(original) ?? original
      return { body: Readable.from(stripped), width: null, height: null }
    }
    const pipeline = sharp(original, { animated: pages > 1, limitInputPixels: IMAGE_STRIP_MAX_PIXELS })
      .rotate() // bake the EXIF orientation into the pixels before stripping it
      .keepIccProfile()
    if (format === 'jpeg') pipeline.jpeg({ quality: 95 })
    else if (format === 'webp') pipeline.webp({ quality: 95 })
    const { data, info } = await pipeline.toBuffer({ resolveWithObject: true })
    // Derive the preview from the RESULT: already oriented and stripped, so it
    // needs no re-rotate and can never carry back metadata this step removed.
    // renderImageThumbnail swallows its own failures (and decodes frame 0, not
    // the animated filmstrip this pipeline produces), so a preview problem can
    // never cost us the stripped bytes by falling into the catch below.
    const thumbnail = await renderImageThumbnail(data)
    return { body: Readable.from(data), height: info.height, thumbnail, width: info.width }
  } catch {
    // High-resolution images (> IMAGE_STRIP_MAX_PIXELS) throw from sharp's pixel
    // limit before metadata() returns; strip EXIF/GPS/XMP/text at the container
    // level without decoding pixels so privacy stripping never fails open.
    // Genuinely undecodable content returns null and passes through untouched.
    const stripped = stripImageContainerMetadata(original) ?? original
    return { body: Readable.from(stripped), width: null, height: null }
  }
}

/** Decode bounded receipt pixels before private OCR or vision egress. Malformed photos never pass through. */
export const renderReceiptScanJpeg = (bytes: Buffer): Promise<Buffer> =>
  sharp(bytes, { limitInputPixels: 25_000_000 }).rotate()
    .resize({ width: 3072, height: 3072, fit: 'inside', withoutEnlargement: true })
    .flatten({ background: 'white' }).jpeg({ quality: 90 }).toBuffer()

/**
 * Strictly decode and re-encode an invoice logo (PNG or JPEG only) within a 16.8 MP pixel ceiling,
 * baking EXIF orientation and stripping all EXIF/XMP/trailing polyglot payloads.
 */
export const canonicalizeInvoiceLogoRaster = async (
  bytes: Buffer,
  mimeType: 'image/png' | 'image/jpeg',
): Promise<{ bytes: Buffer; width: number; height: number }> => {
  const pipeline = sharp(bytes, { limitInputPixels: 16_777_216, failOn: 'error' }).rotate()
  if (mimeType === 'image/png') pipeline.png({ compressionLevel: 9 })
  else pipeline.jpeg({ quality: 92, mozjpeg: false })
  const { data, info } = await pipeline.toBuffer({ resolveWithObject: true })
  return { bytes: data, width: info.width, height: info.height }
}
