import { AgentAccessScope, type AgentAccessCredential, type PrismaClient } from '@prisma/client'
import { loadLedgerIdentitySettings } from '@nessie/runtime'
import { APPROVAL_ACCESS_SCOPES } from '../../mcp/scopes.js'

type Credential = Pick<AgentAccessCredential, 'accessScopes' | 'oauthClientId' | 'resourceTeamId'
  | 'resourceOrigin' | 'scopes' | 'uoaIdentity' | 'userId'>

const ledgerSigningConfigured = loadLedgerIdentitySettings() !== null

export const isMcpAccessInheritanceEnabled = async (
  prisma: Pick<PrismaClient, 'user'>, userId: string,
): Promise<boolean> => {
  const user = await prisma.user.findUnique({
    where: { id: userId }, select: { mcpAccessInheritanceEnabled: true },
  })
  return user?.mcpAccessInheritanceEnabled === true
}

export const activeAgentScopes = (credential: Pick<Credential, 'accessScopes' | 'scopes'>): AgentAccessScope[] =>
  credential.accessScopes?.length ? credential.accessScopes : credential.scopes

export const canInheritMcpResources = (
  credential: Pick<Credential, 'accessScopes' | 'oauthClientId' | 'resourceOrigin'>,
  inheritanceEnabled: boolean,
): boolean =>
  inheritanceEnabled && !credential.oauthClientId && !credential.resourceOrigin && !credential.accessScopes?.length

export const readMcpAccessPolicy = async (prisma: Pick<PrismaClient, 'user'>, credential: Credential) => {
  const inheritanceEnabled = !credential.resourceTeamId
    && await isMcpAccessInheritanceEnabled(prisma, credential.userId)
  // OAuth scopes, including explicit restrictions on the active access token, are a protocol ceiling.
  // Keep the audience check distinct. It applies to every call regardless of inheritance.
  const canExpandScopes = canInheritMcpResources(credential, inheritanceEnabled)
  const granted = activeAgentScopes(credential)
  const scopes = canExpandScopes ? Object.values(AgentAccessScope).filter(scope => {
    if (granted.includes(scope)) return true
    if (scope === 'finance_read' || scope === 'finance_write' || APPROVAL_ACCESS_SCOPES.includes(scope)) return false
    return !scope.startsWith('documents_') || !ledgerSigningConfigured || !!credential.uoaIdentity
  })
    : granted
  return { inheritanceEnabled, scopes }
}
