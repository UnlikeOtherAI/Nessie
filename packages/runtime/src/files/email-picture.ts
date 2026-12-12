import { EMAIL_MEDIA_LIMITS, EMAIL_PICTURE_MIMES } from '@nessie/schemas'
import sharp from 'sharp'

const FORMATS: Readonly<Record<string, string>> = {
  'image/png': 'png', 'image/jpeg': 'jpeg', 'image/gif': 'gif', 'image/webp': 'webp',
}

export const isEmailPictureMime = (mime: string): boolean => (EMAIL_PICTURE_MIMES as readonly string[]).includes(mime)

export const emailPictureByteLimit = (mime: string): number => mime === 'image/gif'
  ? EMAIL_MEDIA_LIMITS.animatedGifBytes : EMAIL_MEDIA_LIMITS.pictureSourceBytes

/** Preserve a plain GIF's animation. Play renditions use its first frame. */
export const renderEmailPicture = async (bytes: Buffer, mime: string, play: boolean) => {
  if (!isEmailPictureMime(mime) || bytes.length > emailPictureByteLimit(mime)) return null
  const source = sharp(bytes, { limitInputPixels: 40_000_000 })
  const meta = await source.metadata()
  if (meta.format !== FORMATS[mime] || !meta.width || !meta.height) return null
  if (mime === 'image/gif' && !play && meta.width <= EMAIL_MEDIA_LIMITS.renditionWidth && meta.height <= 6000) {
    return { data: bytes, mime, width: meta.width, height: meta.height }
  }

  const output = mime === 'image/png' || meta.hasAlpha ? 'png' : 'jpeg'
  const resized = source.autoOrient().resize({ width: EMAIL_MEDIA_LIMITS.renditionWidth, height: 6000, fit: 'inside',
    withoutEnlargement: true })
  const frame = play ? await resized.toBuffer({ resolveWithObject: true }) : null
  const pipeline = frame ? sharp(frame.data).composite([{
    input: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 100 100">'
      + '<circle cx="50" cy="50" r="48" fill="#171717" fill-opacity=".8"/>'
      + '<path d="M40 29L73 50 40 71Z" fill="#fff"/></svg>'),
    density: Math.max(1, Math.floor(Math.min(72, frame.info.width / 4, frame.info.height / 4))),
    gravity: 'centre',
  }]) : resized
  const { data, info } = await pipeline.toFormat(output).toBuffer({ resolveWithObject: true })
  return { data, width: info.width, height: info.height, mime: `image/${output}` }
}
