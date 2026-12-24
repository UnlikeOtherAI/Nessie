import '../html-studio.css'
import { Suspense, type CSSProperties, type FocusEvent, type ReactNode, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { lazyDoorway } from '../../../../hooks/lazy-doorway'
import { Icon } from '../../../primitives/icons'
import { Skeleton } from '../../../primitives/Skeleton'
import { ColumnEdgeResizer } from '../../../shared/ColumnEdgeResizer'
import type { DesignStudio } from '../DesignConversation'
import { DesignReply } from './DesignReply'
import type { DesignChat } from './useDesignChat'

// The conversation brings the whole channel workspace with it, so it loads with the first chat shown.
const DesignConversation = lazyDoorway(() => import('../DesignConversation').then((module) => module.DesignConversation))

/** A design and the chat about it: a website's file or a wireframe, with the designer on the left. */
export const DesignStudioFrame = ({
  chat, chatRef, children, onChatFocus, onReplySeen, pageId, rootRef, studio, testId,
}: {
  chat: DesignChat
  chatRef?: RefObject<HTMLElement | null>
  children: ReactNode
  /** The person turned to the chat. */
  onChatFocus?: (event: FocusEvent<HTMLElement>) => void
  /** An answer came while the chat was put away. Called once the person has seen it. */
  onReplySeen?: () => void
  pageId: string
  rootRef: (element: HTMLDivElement | null) => void
  studio: DesignStudio
  testId: string
}) => {
  const { t } = useTranslation('knowledgeContent')
  const back = t('htmlWorkbench.agent.back')
  return <div className="html-studio" data-chat={chat.shown ? (chat.beside ? 'beside' : 'cover') : 'off'}
    data-testid={testId} ref={rootRef}>
    {chat.shown ? <aside aria-label={t('htmlWorkbench.agent.chat')} className="html-studio-chat"
      onFocusCapture={onChatFocus} ref={chatRef}
      style={chat.beside ? { '--html-chat-width': `${chat.width}px` } as CSSProperties : undefined}>
      <div className="html-studio-chat-body">
        {chat.beside ? null : <div className="html-studio-chat-top">
          <span>{t('htmlWorkbench.agent.chat')}</span>
          <button type="button" className="admin-button admin-button-secondary admin-button-compact"
            aria-label={back} title={back} onClick={() => chat.show(false)}>
            <Icon name="x" size="sm" />
          </button>
        </div>}
        <Suspense fallback={<Skeleton className="p-4" label={t('wireframe.openingChat')} variant="feed" />}>
          <DesignConversation studio={studio} pageId={pageId} onClose={() => chat.show(false)} />
        </Suspense>
      </div>
      {chat.beside ? <ColumnEdgeResizer edge="end" label={t('htmlWorkbench.agent.resize')} max={chat.max}
        min={chat.min} width={chat.width} onResize={chat.resize} /> : null}
    </aside> : null}
    <div className="html-studio-main">
      <div className="html-studio-design">{children}</div>
      {onReplySeen ? <DesignReply onOpen={() => chat.show(true)} onSeen={onReplySeen} pageId={pageId} /> : null}
    </div>
  </div>
}
