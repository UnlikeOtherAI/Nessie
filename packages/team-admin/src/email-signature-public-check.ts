import { Readable } from 'node:stream'
import { readEmailPictureBytes } from './email-picture-bytes.js'
import { safeFetch } from '@nessie/runtime'

/**
 * Whether a published signature picture can actually be read by a stranger.
 * Writing an object under `public/` says nothing about who may read it back:
 * that is the store's policy (MinIO's anonymous `download` on the prefix, an
 * AWS bucket policy that Block Public Access may silently override, a CDN's
 * origin access), and every provider gets it wrong differently. So after a
 * copy is written, the API fetches it the way a recipient's mail app will —
 * anonymously, through `publicAssetUrl` — and links it only if that works.
 */

export type PublicImageProbe = (url: string) => Promise<{ status: number; contentType: string | null; bytes: number }>

/** A picture this large is never a signature; the read stops instead of buffering it. */
const PROBE_MAX_BYTES = 20 * 1024 * 1024

export const anonymousPublicImageProbe: PublicImageProbe = async (url) => {
  const response = await safeFetch(url, { method: 'GET' }, { redirectPolicy: 'follow' })
  const declared = Number(response.headers.get('content-length'))
  if (Number.isFinite(declared) && declared > PROBE_MAX_BYTES) {
    await response.body?.cancel()
    return { status: response.status, contentType: response.headers.get('content-type'), bytes: declared }
  }
  const body = response.body ? await readEmailPictureBytes(
    Readable.from(response.body as unknown as AsyncIterable<Uint8Array>), PROBE_MAX_BYTES) : null
  return { status: response.status, contentType: response.headers.get('content-type'), bytes: body?.byteLength ?? -1 }
}

export const publicEmailImageUrl = (publicAssetUrl: string, publicKey: string): string =>
  `${publicAssetUrl.replace(/\/+$/, '')}/${publicKey.split('/').map(encodeURIComponent).join('/')}`

/**
 * The public keys a stranger cannot read back exactly: not a 200, not an
 * image, or not the bytes that were published. A probe that throws (DNS, TLS,
 * a refused address) counts as unreadable.
 */
export const unreadablePublicEmailImages = async (
  probe: PublicImageProbe,
  input: { publicAssetUrl: string; images: readonly { publicKey: string; sizeBytes: number }[] },
): Promise<string[]> => {
  const unreadable: string[] = []
  for (const image of input.images) {
    try {
      const read = await probe(publicEmailImageUrl(input.publicAssetUrl, image.publicKey))
      if (read.status !== 200 || !read.contentType?.toLowerCase().startsWith('image/')
        || read.bytes !== image.sizeBytes) unreadable.push(image.publicKey)
    } catch {
      unreadable.push(image.publicKey)
    }
  }
  return unreadable
}

export const signaturePublicObjectUrl = publicEmailImageUrl
export const unreadableSignaturePublicImages = unreadablePublicEmailImages
