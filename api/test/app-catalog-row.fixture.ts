/**
 * A current catalogue row, as the store and its classification read it. The
 * connection-card presenter selects the full store row to decide each
 * candidate's trust, so every fake that answers its `findMany` returns this.
 */
export const catalogRow = (appId: string, authMethod: 'none' | 'oauth2', contentOrigin: string | null = null) => ({
  id: appId, registryName: 'app.linear/mcp', name: 'linear', label: 'Linear', description: 'Project planning',
  slug: 'linear', displayName: 'Linear', shortDescription: 'Project planning and issue tracking',
  longDescription: null, vendor: 'Linear', websiteUrl: null, documentationUrl: null, repositoryUrl: null,
  iconUrl: null, iconAttachmentId: null, iconResolvedAt: null, primaryCategory: 'productivity', categories: [],
  tags: [], aliases: [], trustLevel: 'verified', nessieApproved: false, madeByNessie: false, ownedCatalogId: null,
  ownedCatalogMaterialDigest: null, ownedCatalogEvidence: null, ownedCatalogLifecycle: null,
  distribution: 'remote', authMethod, appSource: 'mcp_registry', featured: false, featuredOrder: null,
  toolCount: 67, resourceCount: null, promptCount: null, locked: false, lockedAt: null, lockedBy: null,
  status: 'active', visibility: 'public', organizationId: null, integratedProducts: [], purposeDescriptor: null,
  protocol: 'streamable_http', authConfig: null, defaultTransportConfig: { url: 'https://mcp.linear.app/mcp' },
  registryVersion: null, contentOrigin, endorsedDigest: null, activeContentReviewId: null,
  contentCapabilitySnapshot: null,
})
