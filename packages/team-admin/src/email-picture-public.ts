import type { FileService, LedgerAttribution } from '@nessie/runtime'

const EXTENSIONS: Readonly<Record<string, string>> = {
  'image/gif': 'gif', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp',
}

export const publicEmailPictureKey = (kind: 'email-media' | 'email-signature',
  organizationId: string, id: string, mime: string): string | null => {
  const extension = EXTENSIONS[mime.split(';')[0]?.trim().toLowerCase() ?? '']
  return extension ? `public/${kind}/${organizationId}/${id.toLowerCase()}.${extension}` : null
}

export const publishPublicEmailPicture = async (files: Pick<FileService, 'publishPublicObject'>, input: {
  kind: 'email-media' | 'email-signature'; organizationId: string; id: string; attachmentId: string
  mime: string; attribution: LedgerAttribution
}): Promise<string | null> => {
  const { organizationId, id, attachmentId, attribution, mime, kind } = input
  const key = publicEmailPictureKey(kind, organizationId, id, mime)
  if (!key) return null
  const result = await files.publishPublicObject(attachmentId, organizationId, key, attribution)
  return result?.publicKey ?? null
}
