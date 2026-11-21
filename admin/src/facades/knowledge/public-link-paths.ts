// Matches DOCUMENT_PUBLIC_LINK_MANAGEMENT_PATHS on the server tranche.
export const documentPublicLinkManagementPaths = {
  page: (pageId: string) => `/api/knowledge-base/pages/${pageId}/public-link`,
  list: '/api/knowledge-base/public-links',
} as const
