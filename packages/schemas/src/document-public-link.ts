import { z } from 'zod'

const downloadLimit = z.number().int().min(1).max(100000)
export const DownloadPolicySchema = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('everyone') }).strict(),
  z.object({ mode: z.literal('count'), limit: downloadLimit.default(3) }).strict(),
  z.object({ mode: z.literal('until'), expiresAt: z.string().datetime() }).strict(),
  z.object({
    mode: z.literal('email'), email: z.string().trim().email().max(254), limit: downloadLimit.default(3),
  }).strict(),
])
export type DownloadPolicy = z.infer<typeof DownloadPolicySchema>

export const DocumentPublicLinkSchema = z.object({
  download: z.object({
    mode: z.enum(['everyone', 'count', 'until', 'email']),
    remaining: z.number().int().nonnegative().nullable(),
    expiresAt: z.string().datetime().nullable(),
    email: z.string().email().optional(),
    available: z.boolean(),
  }).optional(),
  pageId: z.string().uuid(),
  url: z.string().url().regex(/^https?:\/\//i),
  createdAt: z.string().datetime(),
  createdByUserId: z.string().uuid(),
}).strict()
export type DocumentPublicLink = z.infer<typeof DocumentPublicLinkSchema>

export const DocumentPublicLinkReadSchema = z.object({
  link: DocumentPublicLinkSchema.nullable(),
  canManage: z.boolean(),
  downloadOnly: z.literal(true).optional(),
  /** The file is a web page: its link opens the page itself. */
  webPage: z.literal(true).optional(),
  blockedBy: z.enum(['policy', 'kind', 'sensitivity']).nullable(),
}).strict()
export type DocumentPublicLinkRead = z.infer<typeof DocumentPublicLinkReadSchema>

export const DocumentPublicLinkListItemSchema = DocumentPublicLinkSchema.omit({ url: true }).extend({
  spaceId: z.string().uuid(),
  title: z.string(),
  opens: z.boolean(),
  notOpening: z.enum(['policy', 'sensitivity', 'owner', 'expired']).nullable(),
}).strict()
export type DocumentPublicLinkListItem = z.infer<typeof DocumentPublicLinkListItemSchema>

export const SharedDocumentViewSchema = z.object({
  downloadAccess: z.enum(['public', 'email']).optional(),
  title: z.string(),
  kind: z.enum(['document', 'file']),
  viewer: z.enum(['markdown', 'html', 'pdf', 'image', 'video', 'audio', 'download']),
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
  'DOCUMENT_PUBLIC_LINK_EXISTS',
  'DOCUMENT_PUBLIC_LINK_SENSITIVITY',
] as const
export type DocumentPublicLinkErrorCode = (typeof DOCUMENT_PUBLIC_LINK_ERROR_CODES)[number]

export const DOCUMENT_PUBLIC_LINK_PATHS = {
  page: (token: string) => `/shared/${token}`,
  api: (token: string, host?: string) =>
    `/api/shared-documents/${token}${host === undefined ? '' : `?${new URLSearchParams({ host })}`}`,
  content: (token: string) => `/api/shared-documents/${token}/content`,
  download: (token: string) => `/api/shared-documents/${token}/download`,
  code: (token: string) => `/api/shared-documents/${token}/code`,
  attachment: (token: string, attachmentId: string) => `/api/shared-documents/${token}/attachments/${attachmentId}`,
  /** A file beside a shared web page, by the address the page gives it. */
  file: (token: string, address: string) =>
    `/api/shared-documents/${token}/files?${new URLSearchParams({ address })}`,
  logo: (token: string) => `/api/shared-documents/${token}/logo`,
} as const

export const DOCUMENT_PUBLIC_LINK_MANAGEMENT_PATHS = {
  page: (pageId: string) => `/api/v1/knowledge/pages/${pageId}/public-link`,
  email: (pageId: string) => `/api/v1/knowledge/pages/${pageId}/public-link/email`,
  list: '/api/v1/knowledge/public-links',
} as const

export const DOCUMENT_PUBLIC_LINKS_SETTING_KEY = 'documents.publicLinks'
export const DocumentPublicLinksSettingSchema = z.enum(['allowed', 'off'])
export type DocumentPublicLinksSetting = z.infer<typeof DocumentPublicLinksSettingSchema>
export const DEFAULT_DOCUMENT_PUBLIC_LINKS_SETTING: DocumentPublicLinksSetting = 'allowed'
