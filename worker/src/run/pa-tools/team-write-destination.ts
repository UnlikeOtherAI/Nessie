import { subtractImpliedScopes } from '../execute/disclosure-basis.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'

/** Content without its own basis can enter a team surface only from sources the whole team may read. */
export const assertTeamWriteDestination = (context: BuiltinToolRuntimeContext,
  scope: { organizationId: string; teamId: string }, refusal: string): void => {
  const beyond = subtractImpliedScopes(context.consumedSources?.list() ?? [], [
    { scopeId: scope.organizationId, scopeType: 'organization' },
    { scopeId: scope.teamId, scopeType: 'team' },
  ])
  if (beyond.length > 0) throw new Error(refusal)
}
