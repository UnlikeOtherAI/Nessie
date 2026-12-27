import type { ExecutorSharingView } from '@nessie/schemas'
import { useExecutorSharing, useUpdateExecutorSharing } from '../../../../facades/executors/sharing'
import { useUsers } from '../../../../facades/users/hooks'
import type { UserRecord } from '../../../../lib/api-client'
import { useAuthSession } from '../../../../providers/AuthSessionProvider'

export type PairingSharing = {
  scope: string
  query: { isLoading: boolean; isError: boolean; refetch: () => void }
  everyone: boolean
  onlyOwner: boolean
  users: UserRecord[]
  save: (choice: { everyone: boolean; userIds: string[] }) => Promise<boolean>
}

// Pairing can add access. Only the People tab may change an existing role.
const candidates = (view: ExecutorSharingView, viewerId: string) => {
  const allowed = new Set(view.availablePeople.map(person => person.userId))
  allowed.delete(viewerId)
  if (view.ownerUserId) allowed.delete(view.ownerUserId)
  for (const person of view.people) allowed.delete(person.userId)
  return allowed
}

export const usePairingSharing = (executorId: string | null): PairingSharing => {
  const { me } = useAuthSession()
  const teamId = me?.context.teamId
  const viewerId = me?.user.id
  const sharing = useExecutorSharing(executorId ?? '', executorId ? teamId : undefined)
  const directory = useUsers(Boolean(executorId && teamId))
  const update = useUpdateExecutorSharing()
  const matches = (view?: ExecutorSharingView): view is ExecutorSharingView =>
    Boolean(view && view.teamId === teamId && view.executorId === executorId)
  const view = sharing.data
  const allowed = viewerId && matches(view) ? candidates(view, viewerId) : null
  const invalid = sharing.isSuccess && !matches(view)
  const failed = sharing.isError || invalid || directory.isError
  return {
    scope: `${teamId}:${executorId}:${viewerId}`,
    query: {
      isLoading: !failed && (!allowed || directory.isPending),
      isError: failed,
      refetch: () => {
        if (sharing.isError || invalid) void sharing.refetch()
        if (directory.isError) void directory.refetch()
      },
    },
    everyone: view?.everyone ?? false,
    onlyOwner: Boolean(view && viewerId && view.ownerUserId === viewerId && !view.everyone
      && !view.projects.length && view.people.every(person => person.userId === viewerId)),
    users: directory.data?.filter(user => allowed?.has(user.id)) ?? [],
    save: async ({ everyone, userIds }) => {
      if (failed || !teamId || !executorId || !viewerId || !allowed) return false
      // Recheck after time spent in the dialog or a lost reply. A previous
      // attempt may have applied some grants before the next one failed.
      const current = await sharing.refetch()
      if (!current.isSuccess || !matches(current.data)) return false
      const remaining = candidates(current.data, viewerId)
      const granted = new Set(current.data.people.map(person => person.userId))
      if (userIds.some(id => !allowed.has(id) || (!remaining.has(id) && !granted.has(id)))) return false
      try {
        if (everyone && !current.data.everyone) {
          await update.mutateAsync({ executorId, teamId, change: { kind: 'team', enabled: true } })
        }
        for (const userId of userIds) {
          if (!remaining.has(userId)) continue
          await update.mutateAsync({ executorId, teamId, change: { kind: 'person', role: 'use', userId } })
        }
        return true
      } catch {
        await sharing.refetch()
        return false
      }
    },
  }
}
