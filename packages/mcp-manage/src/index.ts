/**
 * @nessie/mcp-manage — MCP connector management core.
 *
 * The service layer behind the `/api/v1/integrations/mcp/*` REST surface AND the worker's
 * personal-assistant connector tools: catalog CRUD + review lifecycle,
 * instance install/probe/projection, per-principal credentials, OAuth
 * handshake helpers, the encrypted secret store, endpoint discovery, and the
 * public server library. Framework-free by design (Prisma + fetch only) so
 * both the API routes and the worker can share one implementation.
 */

export * from './apps/index.js'
export * from './registry/index.js'
export * from './auth-apply.js'
export * from './first-party-providers.js'
export {
  admitConnectionFields,
  connectionFieldSetOf,
  connectionFieldSetOfTransport,
  ConnectionFieldsError,
  openSealedConnection,
  sealConnectionCredential,
  type ConnectionFieldSet,
} from './connection-fields.js'
export * from './remote-address.js'
export * from './own-oauth-client.js'
export * from './client-credentials.js'
export * from './first-party-tenant.js'
export * from './instance-secret.js'
export * from './mcp-catalog.js'
export * from './mcp-catalog-transport.js'
export * from './mcp-catalog-create.js'
export * from './mcp-catalog-effective-lock.js'
export * from './mcp-catalog-endpoint-lock.js'
export * from './mcp-catalog-list.js'
export * from './mcp-catalog-locking.js'
export * from './mcp-catalog-review.js'
export * from './mcp-catalog-visibility.js'
export * from './mcp-credentials.js'
export * from './mcp-instance-errors.js'
export * from './mcp-instance-probe.js'
export * from './mcp-instance-call.js'
export * from './mcp-request-identity.js'
export * from './external-chat.js'
export * from './mcp-instances.js'
export * from './mcp-oauth.js'
export * from './mcp-oauth-completion.js'
export * from './mcp-oauth-secret-store.js'
export * from './mcp-security.js'
export * from './mcp-tool-registry-projection.js'
export * from './mcp-tool-grant-fingerprint.js'
export * from './mcp-tool-access.js'
export * from './dev-t3-grant.js'
export * from './dev-t3-permission.js'
export * from './dev-t3-connection.js'
export * from './dev-t3-client.js'
export * from './dev-t3-readiness.js'
export * from './dev-thread-log.js'
export * from './agent-explicit-tool-access.js'
export * from './deepwater-agent-access.js'
export * from './deepwater-brief-creation.js'
export * from './deepwater-bundle-grants.js'
export * from './deepwater-contract-upgrade.js'
export * from './deepwater-revocation-guard.js'
export * from './deepwater-team-connector.js'
export * from './deepwater-transition-lock.js'
export * from './product-transition-lock.js'
export * from './deepcrm-human-call.js'
export * from './deepcrm-tool-class.js'
export * from './deepcrm-subject-call.js'
export * from './deepcrm-projection.js'
export * from './deepcrm-sync-read.js'
export * from './deepcrm-sync-state.js'
export * from './deepcrm-announce.js'
export * from './integration-plugin-manifests.js'
export * from './integration-plugin-manifests/deep-water-brief-tools.js'
export * from './integration-plugin-manifests/deep-crm.js'
export * from './agent-tool-policy-registry.js'
export * from './protected-mcp-grant-backfill.js'
export * from './mcp-tool-review.js'
export * from './secret-resolver.js'
export * from './tool-enum-mapping.js'
export * from './library.js'
export * from './managed-products.js'
export * from './discovery.js'
export * from './oauth-discovery.js'
export * from './mcp-credential-health.js'
export * from './apps/app-recovery-offer.js'
export * from './owned-catalog/client.js'
export * from './owned-catalog/material.js'
export * from './owned-catalog/sync.js'
export * from './nessie-apps/sync.js'
export * from './nessie-apps/listing.js'
export { nessieAppRowHash, nessieAppRowMaterial, type NessieAppSyncContext } from './nessie-apps/row-material.js'
export * from './mcp-registry-descriptor.js'
export * from './first-party-connection.js'
export * from './project-setup.js'

export { applyDevT3Organize, devT3OrganizeError, readBackDevT3Organize, t3ThreadWorking } from './dev-t3-organize.js'
export { toolRegistryInstanceVisibilityWhere } from './mcp-user-access.js'
