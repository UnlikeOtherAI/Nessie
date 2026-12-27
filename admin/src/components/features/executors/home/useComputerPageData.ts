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
 * The computer and the reader's access are required for every tab. The two
 * management lists have their own loading and retry states.
 * Document sync is asked about only for a private computer, and a reader it
 * is not answered for (neither owner nor organisation administrator) simply
 * has no Sync tab: `sync` is undefined while it loads and null where there is
 * none.
 */
export const useComputerPageData = (executorId: string, teamId: string | undefined, viewerUserId: string | null) => {
  const { i18n } = useTranslation()
  const locale = i18n.resolvedLanguage ?? i18n.language
  const executors = useExecutors()
  const record = executors.isSuccess ? executors.data.find((candidate) => candidate.id === executorId) : undefined
  const accessQuery = useExecutorAccess(executorId)
  // A failed refresh can still carry the last successful response.
  const access = accessQuery.isSuccess && accessQuery.data.executorId === executorId ? accessQuery.data : undefined
  const canManage = access?.canManage === true
  const grants = useAccountAgentGrants(canManage ? formatAccountId('computer', executorId) : null)
  const sharing = useExecutorSharing(executorId, canManage ? teamId : undefined)
  // A bridge not yet asked which sessions are open has nothing to list; asking would read as "none".
  const reportEnabled = canManage && !codingSessionsUnchecked(access)
  const coding = useExecutorCodingSessions(executorId, reportEnabled)
  // Disabling an observer leaves its cached report (including Close) in place.
  const codingSessions = reportEnabled && coding.isSuccess ? coding.data : null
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
  const required = [executors, accessQuery]
  const status = {
    isError: required.some((query) => query.isError),
    isLoading: required.some((query) => query.isLoading),
    refetch: () => Promise.all(required.map((query) => query.refetch({ cancelRefetch: false }))),
  }
  const hostsHere = useMemo(
    () => (models.data?.hosts ?? []).filter((host) => host.executorId === executorId), [executorId, models.data],
  )
  const agentGrants = canManage && grants.isSuccess ? grants.data : null
  const teamSharing = canManage && teamId && sharing.isSuccess && sharing.data.executorId === executorId
    && sharing.data.teamId === teamId ? sharing.data : null
  const computer = useMemo(() => (record && access ? toComputerDetail({
    access,
    agentGrants,
    codingSessions,
    drafts: (drafts.data ?? []).filter((draft) => draft.executorId === executorId),
    hostSessions: hostSessions.items,
    leases: leases.data ?? null,
    models: hostsHere.length ? [...new Set(hostsHere.flatMap((host) =>
      host.models.map((model) => model.displayName ?? model.name)))] : null,
    personName: (userId) => nameOf('user', userId).name,
    record,
    sharing: teamSharing,
    until: (expiresAt) => executorLeaseUntil(expiresAt, locale),
    viewerUserId,
  }) : null), [access, agentGrants, codingSessions, drafts.data, executorId, hostSessions.items, leases.data, locale,
    hostsHere, nameOf, record, teamSharing, viewerUserId])
  const withSync = useMemo(() => (computer ? { ...computer, sync } : null), [computer, sync])
  return {
    access, accessError: accessQuery.error, codingSessions, computer: withSync, hostSessions, record,
    agentRead: canManage && !grants.isSuccess ? grants : null,
    sharingRead: canManage && teamId && !sharing.isSuccess ? sharing : null,
    status,
  }
}
