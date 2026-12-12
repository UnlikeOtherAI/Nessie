import type { SecretScopeType } from '@nessie/schemas'

/** The render counterpart of canManageSecretScope: own personal keys, or shared scopes for organisation managers. */
export const secretScopeWritable = (
  scope: SecretScopeType,
  { viewerIsOrganizationAdmin }: { viewerIsOrganizationAdmin: boolean },
): boolean => scope === 'personal' || viewerIsOrganizationAdmin
