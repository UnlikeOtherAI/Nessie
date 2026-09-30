import { updateCurrentPersonalPreferences, type UoaOrgRequestDeps } from '@nessie/runtime'
import { requireAdmittedTeamScope, TeamScopeError } from '@nessie/db'

import { readWorkerTeamDirectory } from '../../authority/team-directory.js'
import { runWorkerExternalOperation } from '../../authority/claim-context.js'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { requireActingUserId, resolveActingMember } from './access.js'
import { clampLimit, formatSection } from './tool-output.js'

/** Names, addresses and roles come from the live original-team directory. */
export const runPeopleSearchTool = async (
  context: BuiltinToolRuntimeContext,
  query: string,
  limit: unknown = 10,
  rosterDeps: UoaOrgRequestDeps = {},
): Promise<ToolExecutionResult> => {
  const searchQuery = query.trim()
  if (!searchQuery) throw new Error('query is required.')
  if (requireAdmittedTeamScope().organizationId !== context.channel.organizationId) {
    throw new TeamScopeError('The people search is outside the original claim.')
  }
  const directory = await readWorkerTeamDirectory(rosterDeps)
  const normalized = searchQuery.toLocaleLowerCase()
  const matched = directory.filter((member) => member.displayName.toLocaleLowerCase().includes(normalized)
    || member.email?.toLocaleLowerCase().includes(normalized))
    .sort((left, right) => left.displayName.localeCompare(right.displayName))
    .slice(0, clampLimit(limit, 10))
  const actingUserId = requireActingUserId(context)
  const lines = matched.map((member, index) => {
    const role = member.teamRole ?? member.organizationRole
    const parts = [`userId=${member.userId}`, ...(member.uoaSubject ? [`uoaSub=${member.uoaSubject}`] : []),
      ...(role ? [`role=${role}`] : [])]
    const email = member.email ? ` <${member.email}>` : ''
    const own = member.userId === actingUserId ? ' (you)' : ''
    return `${index + 1}. ${member.displayName}${own}${email} | ${parts.join(' | ')}`
  })
  return {
    inputSummary: `query=${searchQuery}`,
    outputPreview: formatSection(`People (${lines.length}) — current team`, lines)
      || `No people matched "${searchQuery}" in the current team.`,
    toolName: 'people_search',
  }
}

export const runUpdatePreferencesTool = async (
  context: BuiltinToolRuntimeContext,
  preferences: Record<string, unknown> | null,
): Promise<ToolExecutionResult> => {
  if (!preferences || Object.keys(preferences).length === 0) {
    throw new Error('preferences must be a non-empty object.')
  }
  const member = await resolveActingMember(context)
  const updated = await runWorkerExternalOperation(() => updateCurrentPersonalPreferences(preferences))
  return {
    inputSummary: 'preferences',
    outputPreview: `Updated preferences for userId=${member.userId}\n${JSON.stringify(updated)}`,
    toolName: 'update_preferences',
  }
}
