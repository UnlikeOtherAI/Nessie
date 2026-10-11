import type { MetaCallContext } from './client.js'

/*
 * A customer's profile picture (docs/standards/clients-meta-channels.md,
 * "Receiving"). Graph hands back a signed CDN address that expires, so the
 * bytes are fetched once and stored by the caller; nothing here keeps the
 * address. The fetch carries no token — the address is its own capability —
 * and goes through the same pinned transport as every Graph call.
 */

export type MetaPictureMime = 'image/jpeg' | 'image/png' | 'image/webp'

export type MetaCustomerPicture = { bytes: Buffer; mime: MetaPictureMime }

/** A profile picture is tens of kilobytes; anything past this is not one. */
export const META_PICTURE_MAX_BYTES = 2 * 1024 * 1024
const TIMEOUT_MS = 10_000

/** The image type the bytes themselves declare; a server's content type is only a hint. */
export const pictureMimeOf = (bytes: Uint8Array): MetaPictureMime | null => {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg'
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
  if (bytes.length >= png.length && png.every((byte, index) => bytes[index] === byte)) return 'image/png'
  const ascii = (from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to))
  if (bytes.length >= 12 && ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp'
  return null
}

/** The whole body, or null past the cap or when it stops mid-way. */
const readCapped = async (response: Response): Promise<Buffer | null> => {
  if (!response.body) return null
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    for (;;) {
      const next = await reader.read()
      if (next.done) break
      size += next.value.byteLength
      if (size > META_PICTURE_MAX_BYTES) {
        await reader.cancel()
        return null
      }
      chunks.push(next.value)
    }
  } catch {
    return null
  } finally {
    reader.releaseLock()
  }
  return Buffer.concat(chunks)
}

/**
 * The picture at a profile's `profile_pic` address: an HTTPS image of at most
 * 2 MiB whose bytes are JPEG, PNG or WebP. Anything else — a refusal, a
 * redirect to a private address, a page, a timeout — answers null, and the
 * caller keeps the generated face. The cause is dropped: it can name the URL.
 */
export const customerPicture = async (
  { fetchImpl }: MetaCallContext,
  input: { url: string },
): Promise<MetaCustomerPicture | null> => {
  let url: URL
  try {
    url = new URL(input.url)
  } catch {
    return null
  }
  if (url.protocol !== 'https:') return null
  let response: Response
  try {
    response = await fetchImpl(url, {
      method: 'GET',
      headers: { accept: 'image/jpeg, image/png, image/webp', 'accept-encoding': 'identity' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    }, { redirectPolicy: 'follow', maxRedirects: 3 })
  } catch {
    return null
  }
  if (!response.ok || !(response.headers.get('content-type') ?? '').toLowerCase().startsWith('image/')) {
    await response.body?.cancel().catch(() => undefined)
    return null
  }
  const bytes = await readCapped(response)
  const mime = bytes ? pictureMimeOf(bytes) : null
  return bytes && mime ? { bytes, mime } : null
}
