import type { TableAudience } from '@nessie/team-data/tools'

import type { BasisScope } from '../execute/disclosure-basis.js'
import { assertRunWriteReleasable, type ReleasableSources } from '../execute/requester-authority.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'

/*
 * What a table tool's run may read and where it may write
 * (docs/plans/2026-11-17-team-databases/access-and-agents.md → "Disclosure").
 *
 * A read stamps the table's audience: `team:<teamId>` for the team's table,
 * `project:<projectId>` for a project's, the way `clients_outbox_read` stamps
 * the team. A write is a publication to the table's audience, so what the run
 * has read, and what the call reads itself, must be that audience's to read
 * (`teamAudienceBeyondTeamReadable`, with a project's table's project implied
 * as well), or the person whose live turn this is must be in that audience and
 * able to read every other source right now (`assertRunWriteReleasable`), as
 * for the Outbox.
 */

/** Add each audience a result shows to the run's record of what it read. */
export const stampTableReads = (context: BuiltinToolRuntimeContext, audiences: readonly TableAudience[]): void => {
  for (const audience of audiences) context.consumedSources?.add(audience)
}

/**
 * The run's sources and what the call is about to read too, without recording
 * either yet. Only the run's own private conversations count as private
 * conversations: one the call reads (an import's file posted in a private
 * room) but the run had not read is an ordinary scope the person asking must
 * be able to read, for every agent kind.
 */
const withAlsoRead = (
  sources: NonNullable<BuiltinToolRuntimeContext['consumedSources']>, alsoRead: readonly BasisScope[],
): ReleasableSources => ({
  list: () => [...sources.list(), ...alsoRead],
  privateConversationSources: () => sources.privateConversationSources(),
  requester: () => sources.requester(),
})

/**
 * Refuse a write into `audience` unless everything the run read, and what the
 * call reads itself (`alsoRead`: its filters' tables, an import's file), is
 * that audience's to read or released by the person asking.
 */
export const assertTableWriteShareable = async (
  context: BuiltinToolRuntimeContext, toolName: string, audience: TableAudience,
  alsoRead: readonly BasisScope[] = [],
): Promise<void> => {
  const projectId = audience.scopeType === 'project' ? audience.scopeId : undefined
  await assertRunWriteReleasable(context, {
    toolName, surface: 'this table', outcome: 'nothing was written',
    instead: 'A person who may read that source can add it to the table themselves.',
    ...(projectId ? { destination: { projectId }, readers: 'Everyone who reads this table’s project' } : {}),
    ...(context.consumedSources ? { sources: withAlsoRead(context.consumedSources, alsoRead) } : {}),
  })
}
