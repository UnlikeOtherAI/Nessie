import { useTranslation } from 'react-i18next'
import { useDesignConversation } from '../../../facades/knowledge/package-hooks'
import { ChannelWorkspace } from '../channels/workspace/ChannelWorkspace'
import { QueryState } from '../../shared/QueryState'
import { ScreenHeader } from '../../shared/ScreenHeader'
import type { PageHeaderAction } from '../../shared/ResponsivePageHeader'

/**
 * A person's private conversation with the designer about one document: a
 * wireframe package, or an HTML file. What the designer saves is shared with
 * everyone who can open the document; the conversation is not.
 */
export const DesignConversation = ({ pageId, path, html = false, notice, onClose }: {
  pageId: string
  /** The package page the person is looking at. An HTML file is one file and has none. */
  path?: string
  html?: boolean
  /** Something the person should know before asking, such as unsaved edits of their own. */
  notice?: string
  onClose: () => void
}) => {
  const { t } = useTranslation('knowledgeContent')
  const conversation = useDesignConversation(pageId)
  const header = (actions: PageHeaderAction[] = []) => <ScreenHeader role="panel"
    title={html ? t('htmlWorkbench.agent.chat') : t('wireframe.chat')} actions={actions} flowOwnsBack
    onBack={onClose} backLabel={html ? t('htmlWorkbench.agent.back') : t('wireframe.back')}
    below={<>
      <p className="px-3 py-2 text-xs text-[color:var(--tx3)]">
        {html ? t('htmlWorkbench.agent.privacy') : t('wireframe.privacy')}
      </p>
      {notice ? <p role="status" data-testid="design-conversation-notice"
        className="mx-3 mb-2 rounded-lg border border-[color:var(--sep)] bg-[color:var(--panel)] px-3 py-2 text-xs">
        {notice}
      </p> : null}
    </>} />
  return <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col" data-testid="design-conversation">
    {!conversation.data || conversation.isError ? header() : null}
    <QueryState query={conversation} loadingVariant="feed"
      loadingLabel={t('wireframe.openingChat')} errorLabel={t('wireframe.chatError')}>
      {() => conversation.data ? <ChannelWorkspace onRouteBack={onClose} scope={{
        channel: conversation.data.channel, threadId: conversation.data.threadId, agentId: conversation.data.agentId,
        wireframeContext: html ? { pageId, kind: 'html', shareEdits: true } : { pageId, path, shareEdits: true },
        ...(html ? { placeholder: t('htmlWorkbench.agent.placeholder'), emptyState: (
          <div className="p-5">
            <p className="admin-card p-4 text-sm text-[color:var(--tx3)]">{t('htmlWorkbench.agent.empty')}</p>
          </div>
        ) } : {}),
        header,
      }} /> : null}
    </QueryState>
  </div>
}
