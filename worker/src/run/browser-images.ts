import { Readable } from 'node:stream'

import { attributionFromActorContext, type StoreFileInput } from '@nessie/runtime'
import { EXECUTOR_RESULT_IMAGE_MAX_BYTES, type AuthorizedActionContext } from '@nessie/schemas'
import type { PrismaClient } from '@prisma/client'
import type { BrowserImage } from '@unlikeotherai/kelpie-shared/browser-control'

import { fileServiceFor } from './file-service.js'
import { effectiveUserIdOfActor } from './pa-tools/access.js'
import type { ToolImageRef } from './tool-images.js'

/** Browser images enter the ordinary accounted attachment and model-image path once. */
export const keepBrowserImage = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  image: { mimeType: string; data: string },
  options: { admit?: StoreFileInput['admit'] } = {},
): Promise<ToolImageRef> => {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(image.mimeType)
    || !/^[A-Za-z0-9+/]*={0,2}$/u.test(image.data)
    || image.data.length > Math.ceil(EXECUTOR_RESULT_IMAGE_MAX_BYTES / 3) * 4) {
    throw new Error('The browser returned an unsupported or oversized image.')
  }
  const bytes = Buffer.from(image.data, 'base64')
  if (!bytes.length) throw new Error('The browser returned an empty image.')
  const { attachment } = await fileServiceFor(prisma).store({
    attribution: attributionFromActorContext(actorContext),
    body: Readable.from(bytes),
    filename: `browser-screenshot.${image.mimeType.split('/')[1]}`,
    mime: image.mimeType,
    organizationId: actorContext.tenant.organizationId,
    uploaderId: effectiveUserIdOfActor(actorContext),
    ...(options.admit ? { admit: options.admit } : {}),
  })
  return { attachmentId: attachment.id, byteLength: bytes.length, mimeType: image.mimeType }
}

/** Presentation consumes the canonical image; model text never repeats its bytes. */
export const presentBrowserImage = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  image: BrowserImage,
  options: { admit?: StoreFileInput['admit'] } = {},
): Promise<{ output: string; imageRefs: ToolImageRef[] }> => {
  const ref = await keepBrowserImage(prisma, actorContext, image, options)
  return { imageRefs: [ref], output: JSON.stringify({ version: 1, ok: true, value: { type: 'image', ...ref } }) }
}
