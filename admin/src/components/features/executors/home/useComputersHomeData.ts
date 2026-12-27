import { useTranslation } from 'react-i18next'
import type { ExecutorStatus, ExecutorViewerAccess } from '@nessie/schemas'
import { useOwnComputerCount, useRunningSessionCounts } from '../../../../facades/executors/computers'
import { useFolderSyncComputers } from '../../../../facades/executors/folder-sync'
import {
  useExecutorList, useExecutors, useMyExecutorWorkspaceReviews, type ExecutorListRecord,
} from '../../../../facades/executors/hooks'
import {
  withOwnerPause, type ComputerAccess, type ComputerPresence, type ComputerSummary, type ComputersHomeData,
} from './computers-home-model'

/**
 * The seven server states, in the five words a person reads. Not finished
 * (claimed, not yet heard from) and Finishing (being drained) both mean "it
 * is not taking work and there is nothing for you to do", which is Offline.
 */
const PRESENCE: Record<ExecutorStatus, ComputerPresence> = {
  draining: 'offline',
  error: 'error',
  offline: 'offline',
  online: 'online',
  paused: 'paused',
  pending_pairing: 'offline',
  revoked: 'disconnected',
}

export const useComputerAccessWords = () => {
  const { t } = useTranslation('computersHome')
  const { t: commonT } = useTranslation('common')
  return (access: ExecutorViewerAccess): ComputerAccess => {
    if (access.kind === 'owner') return { kind: 'yours' }
    if (access.kind === 'person') return { by: access.owner.name ?? commonT('unknownUser'), kind: 'person' }
    if (access.kind === 'team') return { kind: 'team' }
    const names = access.projects.map((project) => project.name ?? t('access.privateProject'))
    return { kind: 'project', name: names.length ? names.join(', ') : t('access.privateProject') }
  }
}

/**
 * One executor record as a row of the Computers table. A computer that keeps
 * the reader's own documents in step carries the sync mark; only the reader's
 * own computers are ever asked about.
 */
export const useComputerSummaries = () => {
  const accessOf = useComputerAccessWords()
  const running = useRunningSessionCounts()
  const synced = useFolderSyncComputers()
  const live = new Set(synced.data?.computers
    .filter((entry) => entry.status === 'live').map((entry) => entry.executorId))
  return (records: ExecutorListRecord[]): ComputerSummary[] => records.map((record) => ({
    access: accessOf(record.viewerAccess),
    authorizationRevision: record.authorizationRevision,
    id: record.id,
    name: record.label,
    ...(record.platformFacts ? { os: record.platformFacts.platform.os } : {}),
    presence: withOwnerPause(PRESENCE[record.status], record),
    ...(record.lastSeenAt ? { lastSeenAt: record.lastSeenAt } : {}),
    running: running.data?.get(record.id) ?? 0,
    ...(live.has(record.id) ? { syncing: true } : {}),
  }))
}

/**
 * Admin › Computers over the API: the page of computers on screen, whether
 * the reader has set one up themselves (across every page), and the folder
 * edits waiting for them. The computer a draft came from is named only when
 * every waiting draft came from the same one.
 */
export const useComputersHomeData = () => {
  const list = useExecutorList()
  const own = useOwnComputerCount()
  const reviews = useMyExecutorWorkspaceReviews()
  const draftCount = reviews.data?.length ?? 0
  // The full list names the computer a draft came from, even one off this page.
  const catalogue = useExecutors(undefined, draftCount > 0)
  const summaries = useComputerSummaries()
  const sources = new Set(reviews.data?.map((review) => review.executorId))
  const [source] = sources
  const sourceName = sources.size === 1 ? catalogue.data?.find((record) => record.id === source)?.label : undefined
  const data: ComputersHomeData = {
    computers: summaries(list.items),
    // Until the count arrives the page assumes a returning reader, so it opens on the list rather than jumping to it.
    firstTime: own.data === 0,
    total: list.total ?? list.items.length,
    ...(draftCount > 0 ? { drafts: { count: draftCount, ...(sourceName ? { computer: sourceName } : {}) } } : {}),
  }
  return { catalogue, data, list }
}
