import { AgentAccessScope, type AgentAccessCredential, type PrismaClient } from '@prisma/client'

type Credential = Pick<AgentAccessCredential, 'accessScopes' | 'oauthClientId' | 'resourceTeamId'
  | 'resourceOrigin' | 'scopes' | 'userId'>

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

export const readMcpAccessPolicy = async (prisma: Pick<PrismaClient, 'user'>, credential: Credential) => {
  const inheritanceEnabled = !credential.resourceTeamId
    && await isMcpAccessInheritanceEnabled(prisma, credential.userId)
  // OAuth scopes, including explicit restrictions on the active access token, are a protocol ceiling.
  // Keep the audience check distinct. It applies to every call regardless of inheritance.
  const canExpandScopes = inheritanceEnabled && !credential.oauthClientId && !credential.resourceOrigin
    && !credential.accessScopes?.length
  return {
    inheritanceEnabled,
    scopes: canExpandScopes ? Object.values(AgentAccessScope) : activeAgentScopes(credential),
  }
}
