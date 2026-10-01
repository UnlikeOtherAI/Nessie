import { getAuthControl, TeamScopeError } from '@nessie/db'
import { freshTeamAuthority } from '@nessie/runtime'
import { z } from 'zod'

const protocolSchema = z.object({
  providerId: z.string().min(1).max(200),
  providerType: z.enum(['uoa', 'local-bootstrap']),
  pushRegistrationVersion: z.string().regex(/^[1-9]\d*$/),
}).strict()

/** Fixed native metadata of this same original human session, never a newest-session lookup. */
export const readOriginalSessionProtocol = async () => {
  const original = await freshTeamAuthority()
  if (original.scope.authorityKind !== 'human_session' || original.scope.principalKind !== 'user'
    || original.control.kind !== 'interactive_session') throw new TeamScopeError()
  const protocol = protocolSchema.parse(await getAuthControl().getDirectoryBinding(original.control,
    { purpose: 'own_session_protocol' }))
  await original.refresh()
  if (Boolean(original.uoaIdentity) !== (protocol.providerType === 'uoa')) throw new TeamScopeError()
  return protocol
}
