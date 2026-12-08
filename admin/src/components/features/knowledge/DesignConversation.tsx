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
export const DesignConversation = ({ pageId, path, html = false, onClose }: {
  pageId: string
  /** The package page the person is looking at. An HTML file is one file and has none. */
  path?: string
  /**
   * An HTML file's chat stands inside the file's own screen, which already has the title, the
   * Back and the control that puts the chat away: it draws no header of its own.
   */
  html?: boolean
  onClose: () => void
}) => {
  const { t } = useTranslation('knowledgeContent')
  const conversation = useDesignConversation(pageId)
  // An empty header, not none: with none the workspace draws its own, with a second title and Back.
  const header = (actions: PageHeaderAction[] = []) => html ? <></> : <ScreenHeader role="panel"
    title={t('wireframe.chat')} actions={actions} flowOwnsBack onBack={onClose} backLabel={t('wireframe.back')}
    below={<p className="px-3 py-2 text-xs text-[color:var(--tx3)]">{t('wireframe.privacy')}</p>} />
  return <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col" data-testid="design-conversation">
    {!conversation.data || conversation.isError ? header() : null}
    <QueryState query={conversation} loadingVariant="feed"
      loadingLabel={t('wireframe.openingChat')} errorLabel={t('wireframe.chatError')}>
      {() => conversation.data ? <ChannelWorkspace onRouteBack={onClose} scope={{
        channel: conversation.data.channel, threadId: conversation.data.threadId, agentId: conversation.data.agentId,
        wireframeContext: html ? { pageId, kind: 'html', shareEdits: true } : { pageId, path, shareEdits: true },
        ...(html ? { placeholder: t('htmlWorkbench.agent.placeholder'), emptyState: (
          <div className="p-3">
            <div className="admin-card p-3 text-sm text-[color:var(--tx3)]">
              <p>{t('htmlWorkbench.agent.empty')}</p>
              <p className="mt-2 text-xs">{t('htmlWorkbench.agent.privacy')}</p>
            </div>
          </div>
        ) } : {}),
        header,
      }} /> : null}
    </QueryState>
  </div>
}
