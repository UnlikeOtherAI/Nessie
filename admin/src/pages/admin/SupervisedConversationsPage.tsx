import { useParams, useSearchParams } from 'react-router-dom'

import { SupervisedConversationsReader } from '../../components/features/supervision/SupervisedConversationsReader'
import { useSupervisionCopy } from '../../components/features/supervision/supervision-copy'
import { PageBody } from '../../components/shared/PageBody'
import { ScreenHeader } from '../../components/shared/ScreenHeader'
import { useIsOrganizationAdmin } from '../../facades/auth/hooks'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useUsers } from '../../facades/users/hooks'
import { userDisplayLabel } from '../../lib/user-display-label'

/**
 * `/admin/people/:userId/conversations?conversation=<thread>` — the
 * supervisors' reader as a page of its own: where an alert that a supervisor
 * should know something opens (docs/standards/safeguarding-review.md → "Tell
 * a supervisor"). The same component Admin › People opens in a dialog; the
 * routes behind it decide who may read, and a conversation that is no longer
 * readable is simply not there.
 */
export const SupervisedConversationsPage = () => {
  const { copy, ready } = useSupervisionCopy()
  const { userId } = useParams<{ userId?: string }>()
  const [searchParams] = useSearchParams()
  const { me, startupSettled } = useAuthSession()
  const admin = useIsOrganizationAdmin()
  const users = useUsers()
  const person = users.data?.find((user) => user.id === userId)
  const name = userDisplayLabel(person?.displayName)
  if (!userId || !ready || startupSettled === false) return null
  if (!admin || !me?.context.teamId || me.user.id === userId) return (
    <PageBody>{copy('reader.loadFailed')}</PageBody>
  )
  return (
    <div className="flex h-full flex-col" data-testid="supervised-conversations-page">
      <ScreenHeader title={copy('reader.title', { name })} />
      <PageBody>
        <SupervisedConversationsReader
          alertSettingsPath="/settings/notifications"
          initialThreadId={searchParams.get('conversation')}
          key={userId}
          member={{ userId, name }}
        />
      </PageBody>
    </div>
  )
}
