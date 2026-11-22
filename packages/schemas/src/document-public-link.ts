import { z } from 'zod'

export const DocumentPublicLinkSchema = z.object({
  pageId: z.string().uuid(),
  url: z.string().url().regex(/^https?:\/\//i),
  createdAt: z.string().datetime(),
  createdByUserId: z.string().uuid(),
}).strict()
export type DocumentPublicLink = z.infer<typeof DocumentPublicLinkSchema>

export const DocumentPublicLinkReadSchema = z.object({
  link: DocumentPublicLinkSchema.nullable(),
  canManage: z.boolean(),
  blockedBy: z.enum(['policy', 'kind', 'sensitivity']).nullable(),
}).strict()
export type DocumentPublicLinkRead = z.infer<typeof DocumentPublicLinkReadSchema>

export const DocumentPublicLinkListItemSchema = DocumentPublicLinkSchema.omit({ url: true }).extend({
  spaceId: z.string().uuid(),
  title: z.string(),
  opens: z.boolean(),
  notOpening: z.enum(['policy', 'sensitivity', 'owner']).nullable(),
}).strict()
export type DocumentPublicLinkListItem = z.infer<typeof DocumentPublicLinkListItemSchema>

export const SharedDocumentViewSchema = z.object({
  title: z.string(),
  kind: z.enum(['document', 'file']),
  viewer: z.enum(['markdown', 'pdf', 'image', 'video', 'audio', 'download']),
  mime: z.string().nullable(),
  /** Attachment sizes are BigInt in storage. */
  sizeBytes: z.string().regex(/^\d+$/).nullable(),
  organizationName: z.string().nullable(),
  organizationLogoUrl: z.string().nullable().optional(),
  updatedAt: z.string().datetime(),
}).strict()
export type SharedDocumentView = z.infer<typeof SharedDocumentViewSchema>

export const DOCUMENT_PUBLIC_LINK_ERROR_CODES = [
  'DOCUMENT_PUBLIC_LINK_NOT_FOUND',
  'DOCUMENT_PUBLIC_LINK_FORBIDDEN',
  'DOCUMENT_PUBLIC_LINK_POLICY',
  'DOCUMENT_PUBLIC_LINK_KIND',
  'DOCUMENT_PUBLIC_LINK_SENSITIVITY',
] as const
export type DocumentPublicLinkErrorCode = (typeof DOCUMENT_PUBLIC_LINK_ERROR_CODES)[number]

export const DOCUMENT_PUBLIC_LINK_PATHS = {
  page: (token: string) => `/shared/${token}`,
  api: (token: string, host?: string) =>
    `/api/shared-documents/${token}${host === undefined ? '' : `?${new URLSearchParams({ host })}`}`,
  content: (token: string) => `/api/shared-documents/${token}/content`,
  attachment: (token: string, attachmentId: string) => `/api/shared-documents/${token}/attachments/${attachmentId}`,
  logo: (token: string) => `/api/shared-documents/${token}/logo`,
} as const

export const DOCUMENT_PUBLIC_LINK_MANAGEMENT_PATHS = {
  page: (pageId: string) => `/api/knowledge-base/pages/${pageId}/public-link`,
  list: '/api/knowledge-base/public-links',
} as const

export const DOCUMENT_PUBLIC_LINKS_SETTING_KEY = 'documents.publicLinks'
export const DocumentPublicLinksSettingSchema = z.enum(['allowed', 'off'])
export type DocumentPublicLinksSetting = z.infer<typeof DocumentPublicLinksSettingSchema>
export const DEFAULT_DOCUMENT_PUBLIC_LINKS_SETTING: DocumentPublicLinksSetting = 'allowed'
