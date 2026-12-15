import { useTranslation } from 'react-i18next'
import { useDashboardConversation } from '../../../facades/dashboards/conversation'
import { usePhoneLayout } from '../../../navigation/mobile-shell'
import { QueryState } from '../../shared/QueryState'
import { ScreenHeader } from '../../shared/ScreenHeader'
import { ChannelWorkspace } from '../channels/workspace/ChannelWorkspace'
import type { PageHeaderAction } from '../../shared/ResponsivePageHeader'

export const DashboardConversation = ({ dashboardId, onClose }: {
  dashboardId: string
  onClose: () => void
}) => {
  const { t } = useTranslation('dashboards')
  const phone = usePhoneLayout()
  const conversation = useDashboardConversation(dashboardId)
  const header = (actions: PageHeaderAction[] = []) => (
    <ScreenHeader
      actions={actions}
      role={phone ? 'screen' : 'panel'}
      title={t('designer.title')}
      subtitle={t('designer.shared')}
      flowOwnsBack onBack={onClose} backLabel={t('designer.back')}
    />
  )
  return (
    <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col">
      {!conversation.data || conversation.isError ? header() : null}
      <QueryState loadingVariant="feed" query={conversation} loadingLabel={t('designer.loading')} errorLabel={t('designer.error')}>
        {() => conversation.data ? (
          <ChannelWorkspace onRouteBack={onClose}
            scope={{ channel: conversation.data.channel, threadId: conversation.data.threadId,
              agentId: conversation.data.agentId, header }} />
        ) : null}
      </QueryState>
    </div>
  )
}
