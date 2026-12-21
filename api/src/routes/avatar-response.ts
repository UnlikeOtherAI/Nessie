import type { FastifyReply } from 'fastify'

import { renderImageThumbnail } from '@nessie/runtime'

import { sendApiError } from '../lib/api.js'
import type { UoaAvatarImage } from '../services/uoa-avatar.js'

/**
 * Shared HTTP shape for the UOA avatar relays (`routes/users.ts`,
 * `routes/team-avatar.ts`). Both stream third-party image bytes from the
 * same upstream under the same rules, so the headers are defined once.
 */

// Avatars are re-rendered on every mount of every surface, so both the hit and
// the miss must be cacheable — otherwise a deployment without UOA (or with
// mostly unlinked subjects) re-asks the API for each one, forever.
export const AVATAR_CACHE_CONTROL = 'private, max-age=300'

/** Relay image bytes with the download hardening the browser needs. */
export const sendAvatarImage = async (
  reply: FastifyReply,
  original: UoaAvatarImage,
): Promise<FastifyReply> => {
  // The authorized relay owns both variants. Use a distinct URL for bitmap-only clients
  // so a cached WebP never replaces the original artwork for web or iOS.
  let image = original
  const query = reply.request.query
  if (image.contentType === 'image/svg+xml' && query && typeof query === 'object'
    && 'format' in query && query.format === 'raster') {
    const thumbnail = await renderImageThumbnail(image.body, { vector: true })
    if (!thumbnail) {
      sendApiError(reply, 502, 'UOA_AVATAR_UNAVAILABLE', 'The profile picture could not be rendered')
      return reply
    }
    image = { ...image, contentType: thumbnail.mime, body: thumbnail.data }
  }
  reply.header(
    'content-type',
    image.contentType === 'image/svg+xml'
      ? 'image/svg+xml; charset=utf-8'
      : image.contentType,
  )
  reply.header('content-length', image.body.byteLength.toString())
  reply.header('cache-control', AVATAR_CACHE_CONTROL)
  reply.header('x-content-type-options', 'nosniff')
  // Generated avatars are SVG documents; deny them every external reference and
  // script origin even though they are only ever rendered in an <img>.
  reply.header('content-security-policy', "default-src 'none'")
  if (image.source) {
    reply.header('x-uoa-avatar-source', image.source)
    const exposed = String(reply.getHeader('access-control-expose-headers') ?? '')
      .split(',').map((name) => name.trim()).filter(Boolean)
    if (!exposed.some((name) => name.toLowerCase() === 'x-uoa-avatar-source')) exposed.push('x-uoa-avatar-source')
    reply.header('access-control-expose-headers', exposed.join(', '))
  }
  return reply.send(image.body)
}

/**
 * "There is no UOA avatar here" — an unlinked user, a team that was never bound
 * to a UOA team, or a deployment with no UOA at all. Cacheable, because the
 * client asks again on every mount and the answer will not change soon.
 */
export const sendAvatarNotFound = (
  reply: FastifyReply,
  message: string,
): FastifyReply => {
  reply.header('cache-control', AVATAR_CACHE_CONTROL)
  sendApiError(reply, 404, 'AVATAR_NOT_FOUND', message)
  return reply
}
