import { useParams, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { ChannelWorkspace } from '../../components/features/channels/workspace/ChannelWorkspace'
import { QueryState } from '../../components/shared/QueryState'
import { ScreenHeader } from '../../components/shared/ScreenHeader'
import { useCommsAccountActivity } from '../../facades/comms/agents'
import { usePhoneNavigation } from '../../layouts/admin-shell/PhoneNavigationProvider'

/** The account and Inbox open the same retained agent work inside Clients. */
export const CommsActivityPage = () => {
  const { id, threadId } = useParams()
  const [query] = useSearchParams()
  const { t } = useTranslation('comms')
  const navigation = usePhoneNavigation()
  const onBack = () => navigation?.performBack()
  const activity = useCommsAccountActivity(id, threadId ?? query.get('thread'))
  const header = () => <ScreenHeader title={t('agentLine.activity')}
    subtitle={activity.data?.label} onBack={onBack} />
  return <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col">
    {!activity.data || activity.isError ? header() : null}
    <QueryState query={activity} loadingLabel={t('agents.loading')} errorLabel={t('agents.error')}>
      {() => activity.data ? <ChannelWorkspace onRouteBack={onBack}
        scope={{ channel: activity.data.channel, threadId: activity.data.threadId,
          agentId: activity.data.agentId ?? undefined, activityOnly: true, header }} /> : null}
    </QueryState>
  </div>
}
