import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { formatAccountId } from '@nessie/schemas'
import { useAccountAgentGrants } from '../../../../facades/accounts/hooks'
import { useExecutorCodingSessions } from '../../../../facades/executors/coding-sessions'
import { useFolderSyncStatus } from '../../../../facades/executors/folder-sync'
import { useExecutorAccess, useExecutors, useMyExecutorWorkspaceReviews } from '../../../../facades/executors/hooks'
import { useExecutorMachineLeases } from '../../../../facades/executors/leases'
import { useExecutorHostSessions } from '../../../../facades/executors/session-sharing'
import { useExecutorSharing } from '../../../../facades/executors/sharing'
import { useLocalInferenceHosts } from '../../../../facades/local-inference/hooks'
import { useActorNames } from '../../../shared/ActorName'
import { executorLeaseUntil } from '../executor-lease-presentation'
import { codingSessionsUnchecked, toComputerDetail } from './computer-page-data'

/**
 * Every read one computer's page needs, as this reader is answered, folded
 * into the page's own model. The reads only its administrators are answered
 * wait for the access read to say the reader is one, so nobody else asks.
 * The page is ready once the computer, the reader's standing and — for an
 * administrator — the two decisions made on it have arrived; the rest fill in.
 * Document sync is asked about only for a private computer, and a reader it
 * is not answered for (neither owner nor organisation administrator) simply
 * has no Sync tab: `sync` is undefined while it loads and null where there is
 * none.
 */
export const useComputerPageData = (executorId: string, teamId: string | undefined, viewerUserId: string | null) => {
  const { i18n } = useTranslation()
  const locale = i18n.resolvedLanguage ?? i18n.language
  const executors = useExecutors()
  const record = executors.data?.find((candidate) => candidate.id === executorId)
  const accessQuery = useExecutorAccess(executorId)
  // A previous machine's cached answer must never describe this one.
  const access = accessQuery.data?.executorId === executorId ? accessQuery.data : undefined
  const canManage = access?.canManage === true
  const grants = useAccountAgentGrants(canManage ? formatAccountId('computer', executorId) : null)
  const sharing = useExecutorSharing(executorId, canManage ? teamId : undefined)
  // A bridge not yet asked which sessions are open has nothing to list; asking would read as "none".
  const coding = useExecutorCodingSessions(executorId, canManage && !(access && codingSessionsUnchecked(access)))
  const leases = useExecutorMachineLeases(executorId, canManage)
  const hostSessions = useExecutorHostSessions(executorId)
  const drafts = useMyExecutorWorkspaceReviews()
  const models = useLocalInferenceHosts()
  const nameOf = useActorNames()
  const privateComputer = record?.scope.kind === 'private'
  const folderSync = useFolderSyncStatus(executorId, privateComputer)
  const sync = !privateComputer ? null
    : folderSync.isPending ? undefined
      : folderSync.data?.executorId === executorId ? folderSync.data : null
  const required = [executors, accessQuery, ...(canManage ? [grants, ...(teamId ? [sharing] : [])] : [])]
  const status = {
    isError: required.some((query) => query.isError),
    isLoading: required.some((query) => query.isLoading),
    refetch: () => Promise.all(required.map((query) => query.refetch())),
  }
  const hostsHere = useMemo(
    () => (models.data?.hosts ?? []).filter((host) => host.executorId === executorId), [executorId, models.data],
  )
  const computer = useMemo(() => (record && access && !status.isLoading ? toComputerDetail({
    access,
    agentGrants: grants.data ?? null,
    codingSessions: coding.data ?? null,
    drafts: (drafts.data ?? []).filter((draft) => draft.executorId === executorId),
    hostSessions: hostSessions.items,
    leases: leases.data ?? null,
    models: hostsHere.length ? [...new Set(hostsHere.flatMap((host) =>
      host.models.map((model) => model.displayName ?? model.name)))] : null,
    personName: (userId) => nameOf('user', userId).name,
    record,
    sharing: sharing.data?.executorId === executorId ? sharing.data : null,
    until: (expiresAt) => executorLeaseUntil(expiresAt, locale),
    viewerUserId,
  }) : null), [access, coding.data, drafts.data, executorId, grants.data, hostSessions.items, leases.data, locale,
    hostsHere, nameOf, record, sharing.data, status.isLoading, viewerUserId])
  const withSync = useMemo(() => (computer ? { ...computer, sync } : null), [computer, sync])
  return {
    access, accessError: accessQuery.error, codingSessions: coding.data, computer: withSync, hostSessions, record,
    status,
  }
}
