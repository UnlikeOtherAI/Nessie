import { canAccessAttachment } from '@nessie/dashboard'
import { selectedTeamIdOf } from '@nessie/db'
import { attributionFromActorContext, readRasterDimensions, type FileService } from '@nessie/runtime'
import { isAdminActor, SignatureFieldSchema, SignatureOverviewSchema,
  SIGNATURE_PICTURE_UPLOAD_MAX_BYTES, SIGNATURE_PICTURE_UPLOAD_MAX_KB, SignatureTemplateSchema, SignatureValuesSchema,
  type AuthorizedActionContext, type CreateSignatureFieldBody, type UpdateSignatureFieldBody,
  type UpdateSignatureTemplateBody, type UpdateSignatureValuesBody } from '@nessie/schemas'
import {
  anonymousPublicImageProbe, createSignatureField, deleteSignatureField, EmailSignatureError, isSignatureImageMime,
  publishSignaturePublicImages, readSignatureOverview, readSignaturePublicKeys, readSignatureValues,
  saveSignatureTemplate, SignaturePublicImageError, signatureTemplateAttachmentIds, unpublishStaleSignaturePublicImages,
  unreadablePublicEmailImages, updateSignatureField, writeSignatureValues, type PublicImageProbe,
} from '@nessie/team-admin'

import { accountViewer } from './accounts/account-viewer.js'
import type { RouteDeps } from '../routes/types.js'
import { readSignatureAddresses } from './email-signature-addresses.js'

const ERROR_STATUS: Record<EmailSignatureError['code'], number> = {
  FIELD_KEY_INVALID: 400, FIELD_KEY_RESERVED: 400, FIELD_KEY_TAKEN: 409, FIELD_NOT_FOUND: 404,
  UNKNOWN_FIELD: 400, USER_NOT_FOUND: 404,
}

export class SignatureActionError extends Error {
  constructor(
    readonly status: number, readonly code: string, message: string, readonly details?: Record<string, unknown>,
  ) {
    super(message)
  }
}

export const requireSignaturePerson = (actor: AuthorizedActionContext) => {
  if (actor.actor.actorType !== 'user') throw new SignatureActionError(403, 'FORBIDDEN', 'User actor required')
}

export const requireSignatureManager = (actor: AuthorizedActionContext) => {
  requireSignaturePerson(actor)
  if (!isAdminActor(actor)) throw new SignatureActionError(403, 'FORBIDDEN',
    'Only an organisation owner or admin can change the company signature.')
}

export const requireSignatureValuesAccess = (actor: AuthorizedActionContext, userId: string) => {
  requireSignaturePerson(actor)
  if (userId !== actor.actor.actorId && !isAdminActor(actor)) {
    throw new SignatureActionError(404, 'USER_NOT_FOUND', 'That person could not be found.')
  }
}

const writer = (actor: AuthorizedActionContext) => ({ organizationId: actor.tenant.organizationId,
  teamId: selectedTeamIdOf(actor.tenant), userId: actor.actor.actorId })

const signatureCall = async <T>(work: () => Promise<T>): Promise<T> => {
  try {
    return await work()
  } catch (error) {
    if (!(error instanceof EmailSignatureError)) throw error
    throw new SignatureActionError(ERROR_STATUS[error.code], error.code, error.message)
  }
}

/** A signature picture is a logo, not a photo archive; buffering stays bounded. */
export const SIGNATURE_IMAGE_MAX_BYTES = 5 * 1024 * 1024

const readSignatureImageDimensions = async (files: FileService,
  attachment: { id: string; organizationId: string; mime: string; width: number | null; height: number | null }) => {
  // An upload's animated decode can report the height of all frames stacked together.
  const mayBeAnimated = /^image\/(gif|webp)(?:;|$)/i.test(attachment.mime)
  if (!mayBeAnimated && attachment.width && attachment.height) {
    return { width: attachment.width, height: attachment.height }
  }
  const opened = await files.openStream(attachment.id, attachment.organizationId,
    { start: 0, end: SIGNATURE_IMAGE_MAX_BYTES - 1 })
  if (!opened) return null
  const chunks: Buffer[] = []
  let length = 0
  for await (const chunk of opened.stream) {
    const bytes = Buffer.from(chunk)
    length += bytes.length
    if (length > SIGNATURE_IMAGE_MAX_BYTES) return null
    chunks.push(bytes)
  }
  return readRasterDimensions(Buffer.concat(chunks, length))
}

type SignatureLogger = {
  warn: (data: unknown, message: string) => void
  error: (data: unknown, message: string) => void
}

export const createCompanySignatureService = (
  deps: Pick<RouteDeps, 'prisma' | 'config' | 'fileService' | 'uoaAssuranceResolver'>,
  logger: SignatureLogger,
  probePublicImage: PublicImageProbe = anonymousPublicImageProbe,
) => {
  const { fileService, prisma } = deps
  const publicAssetUrl = deps.config?.storage?.publicAssetUrl
  return {
    async overview(actor: AuthorizedActionContext, log = logger) {
      requireSignaturePerson(actor)
      return SignatureOverviewSchema.parse(await readSignatureOverview(prisma, {
        canManage: isAdminActor(actor), organizationId: actor.tenant.organizationId,
        readAddresses: () => readSignatureAddresses(deps, actor, accountViewer(actor)),
        onCoverageError: (error) => log.warn({ err: error }, '[email-signature] coverage unavailable'),
        publicAssetUrl,
      }))
    },
    async saveTemplate(actor: AuthorizedActionContext, body: UpdateSignatureTemplateBody, log = logger) {
      requireSignatureManager(actor)
      // Saving publishes every picture the template shows, so each must be a
      // picture of this organisation that the saving admin may open themselves.
      const ids = signatureTemplateAttachmentIds(body.bodyMarkdown, body.design)
      const attachments = ids.length ? await prisma.attachment.findMany({ where: { id: { in: ids },
        organizationId: actor.tenant.organizationId } }) : []
      const unavailable: string[] = []
      for (const id of ids) {
        const attachment = attachments.find((row) => row.id === id)
        if (!attachment || !isSignatureImageMime(attachment.mime) || !await canAccessAttachment(prisma, attachment, {
          organizationId: actor.tenant.organizationId, teamId: selectedTeamIdOf(actor.tenant),
          userId: actor.actor.actorId, isOrganizationAdmin: true,
          uoaIdentity: actor.actionContext.uoaIdentity, uoaTeamRoles: actor.actionContext.uoaTeamRoles,
        })) unavailable.push(id)
      }
      if (unavailable.length) {
        throw new SignatureActionError(400, 'SIGNATURE_IMAGE_UNAVAILABLE',
          'A picture in the signature is not an image you can share. Upload it again.', { unavailable })
      }
      const organizationId = actor.tenant.organizationId
      const oversized = attachments.filter(({ sizeBytes }) => Number(sizeBytes) > SIGNATURE_PICTURE_UPLOAD_MAX_BYTES)
      if (oversized.length) {
        const published = await prisma.emailSignatureImage.findMany({
          where: { organizationId, attachmentId: { in: oversized.map(({ id }) => id) } },
          select: { attachmentId: true },
        })
        const existing = new Set(published.map(({ attachmentId }) => attachmentId))
        if (oversized.some(({ id }) => !existing.has(id))) {
          throw new SignatureActionError(413, 'SIGNATURE_PICTURE_TOO_LARGE',
            `Signature pictures must be ${SIGNATURE_PICTURE_UPLOAD_MAX_KB} KB or smaller.`)
        }
      }
      const attribution = attributionFromActorContext(actor)
      const dimensions = new Map<string, { width: number; height: number }>()
      for (const attachment of attachments) {
        const size = await readSignatureImageDimensions(fileService, attachment)
        if (size) dimensions.set(attachment.id, size)
      }
      const previousKeys = await readSignaturePublicKeys(prisma, organizationId)
      // Public copies are made — and read back anonymously — before the save, so a
      // saved template never links a copy a recipient cannot open. A store whose
      // permissions refuse the write or the anonymous read (an S3 bucket behind
      // Block Public Access, an IAM policy without `public/*`) does not block the
      // save: every picture keeps the API's own link, which always works, and
      // the misconfiguration is logged. Only a quota refusal refuses the save.
      let publicKeys: Map<string, string | null> | undefined
      const linkThroughApi = () => new Map<string, string | null>(ids.map((id) => [id, null]))
      if (publicAssetUrl && ids.length) {
        try {
          publicKeys = await publishSignaturePublicImages(fileService, { organizationId, attribution, previousKeys,
            attachments: ids.map((id) => ({ id, mime: attachments.find((row) => row.id === id)!.mime })) })
        } catch (error) {
          if (!(error instanceof SignaturePublicImageError)) throw error
          if (error.quotaExceeded) {
            throw new SignatureActionError(507, 'SIGNATURE_IMAGE_PUBLISH_FAILED',
              'A picture in the signature could not be published: storage is full.', { unavailable: error.attachmentIds })
          }
          log.error({ err: error, attachmentIds: error.attachmentIds },
            '[email-signature] public copy failed; pictures keep the API link — check the store allows writes under public/')
          publicKeys = linkThroughApi()
        }
        const copied = [...(publicKeys ?? [])].flatMap(([attachmentId, publicKey]) => publicKey
          ? [{ publicKey,
            sizeBytes: Number(attachments.find((row) => row.id.toLowerCase() === attachmentId)!.sizeBytes) }]
          : [])
        if (copied.length) {
          const unreadable = await unreadablePublicEmailImages(probePublicImage, { publicAssetUrl, images: copied })
          if (unreadable.length) {
            log.error({ unreadable, publicAssetUrl }, '[email-signature] public copies are not anonymously '
              + 'readable at NESSIE_STORAGE_PUBLIC_ASSET_URL; pictures keep the API link — check the bucket policy')
            for (const { publicKey } of copied) {
              if (!previousKeys.includes(publicKey)) {
                await fileService.unpublishPublicObject(publicKey, organizationId, attribution).catch(() => undefined)
              }
            }
            publicKeys = linkThroughApi()
          }
        }
      }
      const saved = await saveSignatureTemplate(prisma, writer(actor),
        { ...body, publishedAttachmentIds: ids, publicKeys, dimensions })
      await unpublishStaleSignaturePublicImages(prisma, fileService, { organizationId, attribution, previousKeys,
        onError: (publicKey, error) => log.error({ err: error, publicKey },
          '[email-signature] unpublish failed') })
      return SignatureTemplateSchema.parse(saved)
    },
    async createField(actor: AuthorizedActionContext, body: CreateSignatureFieldBody) {
      requireSignatureManager(actor)
      return signatureCall(async () => SignatureFieldSchema.parse(
        await createSignatureField(prisma, writer(actor), body)))
    },
    async updateField(actor: AuthorizedActionContext, fieldId: string, body: UpdateSignatureFieldBody) {
      requireSignatureManager(actor)
      return signatureCall(async () => SignatureFieldSchema.parse(
        await updateSignatureField(prisma, writer(actor), fieldId, body)))
    },
    async deleteField(actor: AuthorizedActionContext, fieldId: string) {
      requireSignatureManager(actor)
      await signatureCall(() => deleteSignatureField(prisma, writer(actor), fieldId))
    },
    async values(actor: AuthorizedActionContext, userId: string, body?: UpdateSignatureValuesBody) {
      requireSignatureValuesAccess(actor, userId)
      return signatureCall(async () => SignatureValuesSchema.parse(body
        ? await writeSignatureValues(prisma, writer(actor), { userId, values: body.values })
        : await readSignatureValues(prisma, { organizationId: actor.tenant.organizationId, userId })))
    },
  }
}
