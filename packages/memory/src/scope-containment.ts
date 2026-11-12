import type { AccessibleScopes } from './scopes.js'

/**
 * The scope chain a destination surface itself sits on. Every `Channel` carries
 * an organization → optional project → team → channel chain. Clients activity
 * rooms have no project and imply no project memory audience.
 */
export type DestinationScopeChain = {
  organizationId: string
  projectId: string | null
  teamId: string
  channelId: string
}

/**
 * Containment: narrow accessible scopes to those the *destination* implies.
 *
 * `resolveAccessibleScopes` answers "what may this agent, acting for this user,
 * reach?" — which is deliberately wider than the room the answer lands in. A
 * shared agent recalling a private-project memory into a channel outside that
 * project would be disclosing it to everyone present, and once that reply exists
 * it propagates through the transcript, the realtime wire, consolidated memory,
 * and every artifact derived from the run.
 *
 * Containment removes the possibility rather than tracking it: a run whose
 * destination is narrower than its reach recalls only what the destination's own
 * chain already implies, so nothing cross-scope enters the run at all. This is
 * the safe floor the full disclosure boundary is built behind — see
 * docs/plans/2026-08-11-disclosure-boundaries-build.md.
 *
 * `user`-audience (private) memories are never implied by any destination, so
 * they are always dropped here. Personal-assistant runs must therefore NOT be
 * contained — the PA acts as its owner, in a DM whose only human is that owner.
 *
 * Structural only: this compares scope ids, never message content.
 */
export const constrainScopesToDestination = (
  scopes: AccessibleScopes,
  destination: DestinationScopeChain,
): AccessibleScopes => ({
  ...keepAudiences(scopes, new Set<string>([
    `organization:${destination.organizationId}`,
    ...(destination.projectId ? [`project:${destination.projectId}`] : []),
    `team:${destination.teamId}`,
    `channel:${destination.channelId}`,
  ])),
  // Past-conversation search narrows to the destination channel for the same
  // reason: another channel's history is not implied by this room.
  channelIds: scopes.channelIds.filter((id) => id === destination.channelId),
})

/**
 * The scopes a project write implies: its organisation and the project itself.
 *
 * A ticket, checklist, label or board is readable by every project reader, so
 * the write gate (`assertProjectWriteDestination`,
 * `worker/src/run/pa-tools/ticket-context.ts`) refuses a run holding any
 * consumed source outside these two — a team or channel audience included,
 * the destination's own channel among them.
 */
const projectWriteScopeKeys = (
  destination: Pick<DestinationScopeChain, 'organizationId' | 'projectId'>,
): Set<string> => new Set([
  `organization:${destination.organizationId}`,
  ...(destination.projectId ? [`project:${destination.projectId}`] : []),
])

/**
 * Project-write containment: the narrower floor for a contained run that also
 * holds project-delegated write tools.
 *
 * Destination containment admits the room's team and channel audiences, which
 * is right for a reply — everyone in the room already has them — and wrong for
 * a run that can write tickets, because the project write gate refuses every
 * one of them. Recalling such a memory silently shut every ticket write for the
 * rest of the run. So a run that can write into its project recalls only what
 * every project reader already has, and the gate itself is unchanged. The
 * trade-off is in `docs/standards/disclosure-boundaries.md`.
 *
 * A subset of `constrainScopesToDestination` by construction.
 */
export const constrainScopesToProjectWrite = (
  scopes: AccessibleScopes,
  destination: DestinationScopeChain,
): AccessibleScopes => {
  const contained = constrainScopesToDestination(scopes, destination)
  return {
    ...keepAudiences(contained, projectWriteScopeKeys(destination)),
    channelIds: contained.channelIds,
  }
}

/**
 * Whether every scope of one recalled item is one a project write implies.
 *
 * The recall-side twin of `constrainScopesToProjectWrite`: a thought's audience
 * can pass the search while a private conversation it was captured from would
 * still enter the run as a channel scope, so the item's whole lineage is judged.
 * Structural only, like the rest of this file.
 */
export const isWithinProjectWriteScopes = (
  scopes: readonly ScopeRef[],
  destination: Pick<DestinationScopeChain, 'organizationId' | 'projectId'>,
): boolean => {
  const implied = projectWriteScopeKeys(destination)
  return scopes.every((scope) => implied.has(`${scope.scopeType}:${scope.scopeId}`))
}

const keepAudiences = (
  scopes: AccessibleScopes,
  implied: ReadonlySet<string>,
): Pick<AccessibleScopes, 'audienceIds' | 'audienceTypes'> => {
  const audienceTypes: string[] = []
  const audienceIds: string[] = []
  for (let index = 0; index < scopes.audienceTypes.length; index += 1) {
    const audienceType = scopes.audienceTypes[index]
    const audienceId = scopes.audienceIds[index]
    if (audienceType === undefined || audienceId === undefined) {
      continue
    }
    if (implied.has(`${audienceType}:${audienceId}`)) {
      audienceTypes.push(audienceType)
      audienceIds.push(audienceId)
    }
  }
  return { audienceTypes, audienceIds }
}

/**
 * A record that carries the shared scoped-content shape: a `visibility` plus the
 * tenant chain it is scoped against. `Thought` and `KnowledgeSpace` both satisfy
 * it by construction, which is why one resolver serves both.
 */
export type ScopedRecord = {
  visibility: string
  organizationId: string
  projectId?: string | null
  teamId?: string | null
  channelId?: string | null
  userId?: string | null
}

/**
 * The scope of a source nobody can place: a record that names no id at its own
 * visibility level and no person to fall back to. No viewer holds it, so a
 * reply built from such a source is withheld from every reader rather than
 * published to all of them.
 */
export const UNKNOWN_SOURCE_SCOPE_TYPE = 'unknown_source'

const scopeAtVisibility = (record: ScopedRecord): ScopeRef | null => {
  switch (record.visibility) {
    case 'private':
      return record.userId ? { scopeId: record.userId, scopeType: 'user' } : null
    case 'channel':
      return record.channelId ? { scopeId: record.channelId, scopeType: 'channel' } : null
    case 'team':
      return record.teamId ? { scopeId: record.teamId, scopeType: 'team' } : null
    case 'project':
      return record.projectId ? { scopeId: record.projectId, scopeType: 'project' } : null
    case 'organization':
      return { scopeId: record.organizationId, scopeType: 'organization' }
    default:
      return null
  }
}

/**
 * The single scope a scoped record lives at, in disclosure-basis vocabulary.
 *
 * A thought stores its audience as an explicit `(audience_type, audience_id)`
 * pair, but a knowledge space stores `visibility` plus the chain — the same fact
 * in a different shape. Resolving it here keeps one mapping from visibility to
 * audience type instead of a second copy beside every reader.
 *
 * Unknown means private (docs/standards/disclosure-boundaries.md, rule 5): a
 * record that names no id at its own visibility level, or a visibility this
 * mapping does not know, belongs to its person (`user:<userId>`), and with no
 * person to nobody (`UNKNOWN_SOURCE_SCOPE_TYPE`). It used to return null here,
 * which a reader takes as "no scope to be outside of" — so the source nobody
 * could place was the one that published a reply to everyone.
 */
export const scopeForVisibility = (record: ScopedRecord): ScopeRef =>
  scopeAtVisibility(record)
  ?? (record.userId
    ? { scopeId: record.userId, scopeType: 'user' }
    : { scopeId: record.organizationId, scopeType: UNKNOWN_SOURCE_SCOPE_TYPE })

export type ScopeRef = { scopeType: string; scopeId: string }
