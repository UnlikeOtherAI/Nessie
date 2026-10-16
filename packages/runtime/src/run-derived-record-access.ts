import { type Prisma, type PrismaClient } from '@prisma/client'
import { channelInTeamWhere } from '@nessie/db'
import type { UoaSessionIdentity } from '@nessie/schemas'

import { canReadAgentMailbox } from './agent-mailbox-access.js'
import { resolveDisclosureViewer, resolveGrantedScopeKeysForRecords, type DisclosureGrantRecord } from './disclosure-access.js'
import { viewerSatisfiesBasis } from './disclosure-predicate.js'
import { liveEntitlementsMatchReader } from './disclosure-viewer.js'
import { resolveLiveEntitlements, type LiveEntitlements } from './uoa-live-entitlements.js'
import type { RunDisclosurePrisma } from './run-disclosure.js'

type RunReader = {
  organizationId: string
  /** The request's selected team, also applied to the run's source room. */
  teamId: string
  liveEntitlements?: LiveEntitlements
  uoaIdentity: UoaSessionIdentity | undefined
  userId: string
}

const runSelect = {
  agentId: true,
  id: true,
  basisScopes: { select: { scopeId: true, scopeType: true } },
  thread: { select: {
    channelId: true,
    emailConversation: { select: { id: true } },
    channel: { select: {
      systemChannelType: true, teamId: true, projectId: true,
      project: { select: { teamId: true, teams: { select: { id: true }, orderBy: { createdAt: 'asc' }, take: 1 } } },
      agentMailbox: { select: { id: true, teamId: true } },
    } },
  } },
  triggerMessage: { select: {
    id: true,
    basisScopes: { select: { scopeId: true, scopeType: true } },
    disclosureSources: { select: { sourceAuthorUserId: true, sourceChannelId: true } },
  } },
} satisfies Prisma.RunSelect

type RunRow = Prisma.RunGetPayload<{ select: typeof runSelect }>

const owningTeam = (run: RunRow): string | null => {
  const channel = run.thread.channel
  return channel.systemChannelType === 'client_channel' && channel.projectId === null
    ? channel.teamId : channel.project?.teamId ?? channel.project?.teams[0]?.id ?? null
}

const subjectsOf = (run: RunRow): DisclosureGrantRecord[] => [
  { agentId: run.agentId, basis: run.basisScopes, destinationChannelId: run.thread.channelId,
    key: `run:${run.id}`, messageId: null },
  ...(run.triggerMessage ? [{
    agentId: run.agentId, basis: run.triggerMessage.basisScopes, destinationChannelId: run.thread.channelId,
    disclosureSources: run.triggerMessage.disclosureSources,
    key: `trigger:${run.id}`, messageId: run.triggerMessage.id,
  }] : []),
]

/** One selected-team viewer/grant resolution for all run and trigger ledgers. */
const readableInTeam = async (
  prisma: RunDisclosurePrisma,
  input: RunReader,
  runs: readonly RunRow[],
  teamId: string | null,
  liveEntitlements: LiveEntitlements,
): Promise<Set<string>> => {
  const subjects = runs.flatMap(subjectsOf)
  const viewer = await resolveDisclosureViewer(prisma, input.organizationId, input.userId, {
    teamId, liveEntitlements, requiredScopes: subjects.flatMap((subject) => subject.basis),
    uoaIdentity: input.uoaIdentity,
  })
  if (viewer.kind !== 'user') return new Set()
  const restricted = subjects.filter((subject) => !viewerSatisfiesBasis(subject.basis, viewer))
  const granted = restricted.length === 0 ? new Map<string, Set<string>>()
    : await resolveGrantedScopeKeysForRecords(prisma, {
      channelId: runs[0]!.thread.channelId,
      records: restricted,
      organizationId: input.organizationId,
      viewerChannelIds: viewer.scopes.filter((scope) => scope.scopeType === 'channel').map((scope) => scope.scopeId),
      viewerUserId: viewer.userId,
    })
  return new Set(runs.filter((run) => subjectsOf(run).every((subject) =>
    viewerSatisfiesBasis(subject.basis, viewer, granted.get(subject.key)))).map((run) => run.id))
}

/**
 * Request-owned run decisions. Distinct run ids are fetched in bounded batches;
 * cards, their epics and progress children reuse these decisions only while
 * this read is being assembled. No permission or UOA roster survives a request.
 */
export const createRunDerivedRecordReader = (prisma: RunDisclosurePrisma, input: RunReader) => {
  const decisions = new Map<string, boolean>()
  const mailboxDecisions = new Map<string, boolean>()
  let live = input.liveEntitlements
  let pending = Promise.resolve()
  const readMissing = async (runIds: readonly string[]): Promise<void> => {
    if (live && !liveEntitlementsMatchReader(live, input.organizationId, input.userId, input.teamId)) {
      for (const id of runIds) decisions.set(id, false)
      return
    }
    for (let offset = 0; offset < runIds.length; offset += 256) {
      const ids = runIds.slice(offset, offset + 256)
      const runs = await prisma.run.findMany({
        where: { id: { in: [...ids] }, thread: { channel: {
          organizationId: input.organizationId,
          ...channelInTeamWhere(input.teamId),
          OR: [
            { visibility: 'public' }, { members: { some: { userId: input.userId } } },
            { systemChannelType: 'agent_email', agentMailbox: { isNot: null } },
          ],
        } } },
        select: runSelect,
      })
      for (const id of ids) decisions.set(id, false)
      const byTeam = new Map<string | null, RunRow[]>()
      for (const run of runs) {
        const mailbox = run.thread.channel.agentMailbox
        if (mailbox && (run.thread.channel.systemChannelType === 'agent_email' || run.thread.emailConversation)) {
          if (!mailboxDecisions.has(mailbox.id)) mailboxDecisions.set(mailbox.id,
            await canReadAgentMailbox(prisma as PrismaClient, {
              mailboxId: mailbox.id, teamId: mailbox.teamId, organizationId: input.organizationId,
              userId: input.userId, uoaIdentity: input.uoaIdentity,
            }))
          if (!mailboxDecisions.get(mailbox.id)) continue
        }
        if (subjectsOf(run).every((subject) => subject.basis.length === 0)) {
          decisions.set(run.id, true)
          continue
        }
        const teamId = owningTeam(run)
        byTeam.set(teamId, [...(byTeam.get(teamId) ?? []), run])
      }
      if (byTeam.size > 0) live ??= await resolveLiveEntitlements(prisma, input)
      for (const [teamId, teamRuns] of byTeam) {
        const readable = await readableInTeam(prisma, input, teamRuns, teamId, live!)
        for (const run of teamRuns) decisions.set(run.id, readable.has(run.id))
      }
    }
  }
  return {
    async readMany(runIds: readonly (string | null)[]): Promise<boolean[]> {
      // Serializing request-local batches also deduplicates concurrent epic
      // groups without starting one query or holding one connection per card.
      const next = pending.then(() => readMissing([...new Set(runIds.filter((id): id is string =>
        id !== null && !decisions.has(id)))]))
      pending = next
      await next
      return runIds.map((id) => id === null || decisions.get(id) === true)
    },
  }
}
