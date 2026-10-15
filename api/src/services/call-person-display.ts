import type { PrismaClient } from '@prisma/client'
import type { UoaSessionIdentity } from '@nessie/schemas'
import { HistoricalPeopleReadError, loadHistoricalPeople, type HistoricalPeopleDeps } from '@nessie/team-admin'
import type { CallRecord } from '../contracts/team.js'
import { callChannelDisplayName, type CallPresentationSource } from './call-record.js'

export type CallPersonViewer = { organizationId: string; userId: string; uoaIdentity?: UoaSessionIdentity }

/** The owning channel has already admitted the viewer before interactive profile I/O. */
export const projectCallPeople = async (
  prisma: PrismaClient, call: CallRecord, source: CallPresentationSource, viewer: CallPersonViewer,
  presentation: 'read' | 'committed' = 'read', deps: HistoricalPeopleDeps = {},
): Promise<CallRecord> => {
  if (source.organizationId !== viewer.organizationId) throw new HistoricalPeopleReadError(403)
  const ids = [call.startedById, ...call.participants.map(person => person.userId),
    ...call.invites.map(person => person.userId)]
  const people = await loadHistoricalPeople(prisma, { organizationId: source.organizationId,
    externalOrgId: source.organization.externalOrgId }, ids, viewer, presentation === 'read', deps)
  return { ...call, channelName: callChannelDisplayName(source),
    startedByDisplayName: people.get(call.startedById)?.displayName ?? null,
    participants: call.participants.map(person => ({ ...person,
      displayName: people.get(person.userId)?.displayName ?? null })),
    invites: call.invites.map(person => ({ ...person, displayName: people.get(person.userId)?.displayName ?? null })),
  }
}

/** Optional post-commit display cannot hide an accepted call transition. */
export const projectCommittedCallPeople = async (
  prisma: PrismaClient, call: CallRecord, viewer: CallPersonViewer,
): Promise<CallRecord> => {
  try {
    const source = await prisma.call.findFirst({
      where: { id: call.id, channelId: call.channelId },
      select: { startedById: true, channel: { select: { label: true, organizationId: true, type: true, dmKey: true,
        systemChannelType: true, dashboardId: true, organization: { select: { externalOrgId: true } } } } },
    })
    if (!source) throw new HistoricalPeopleReadError(503)
    if (source.startedById !== call.startedById) throw new HistoricalPeopleReadError(503)
    return await projectCallPeople(prisma, call, source.channel, viewer, 'committed')
  } catch (error) {
    if (error instanceof HistoricalPeopleReadError && error.statusCode === 403) throw error
    console.warn('Committed call person presentation unavailable', {
      errorType: error instanceof Error ? error.constructor.name : 'unknown',
    })
    return { ...call, channelName: 'Call', startedByDisplayName: null,
      participants: call.participants.map(person => ({ ...person, displayName: null })),
      invites: call.invites.map(person => ({ ...person, displayName: null })),
    }
  }
}
