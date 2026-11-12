import { useTranslation } from 'react-i18next'
import { useWireframeConversation } from '../../../../facades/knowledge/package-hooks'
import { ChannelWorkspace } from '../../channels/workspace/ChannelWorkspace'
import { QueryState } from '../../../shared/QueryState'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import type { PageHeaderAction } from '../../../shared/ResponsivePageHeader'

export const WireframeConversation = ({ pageId, path, onClose }: {
  pageId: string; path?: string; onClose: () => void
}) => {
  const { t } = useTranslation('knowledgeContent')
  const conversation = useWireframeConversation(pageId)
  const header = (actions: PageHeaderAction[] = []) => <ScreenHeader role="panel"
    title={t('wireframe.chat')} actions={actions} flowOwnsBack onBack={onClose} backLabel={t('wireframe.back')}
    below={<p className="px-3 py-2 text-xs text-[color:var(--tx3)]">{t('wireframe.privacy')}</p>} />
  return <div className="flex h-full min-h-0 flex-1 flex-col">
    {!conversation.data || conversation.isError ? header() : null}
    <QueryState query={conversation} loadingVariant="feed"
      loadingLabel={t('wireframe.openingChat')} errorLabel={t('wireframe.chatError')}>
      {() => conversation.data ? <ChannelWorkspace onRouteBack={onClose} scope={{
        channel: conversation.data.channel, threadId: conversation.data.threadId, agentId: conversation.data.agentId,
        wireframeContext: { pageId, path, shareEdits: true }, header,
      }} /> : null}
    </QueryState>
  </div>
}
