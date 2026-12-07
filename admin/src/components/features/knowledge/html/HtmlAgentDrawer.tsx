import { Suspense, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { lazyDoorway } from '../../../../hooks/lazy-doorway'
import { useLocalBack } from '../../../../navigation/LocalBackContext'
import { Skeleton } from '../../../primitives/Skeleton'
import { WorkspaceDrawer } from '../../../shared/WorkspaceDrawer'

// The conversation brings the whole channel workspace with it, so it loads when the chat is first opened.
const DesignConversation = lazyDoorway(() => import('../DesignConversation').then((module) => module.DesignConversation))

/**
 * An HTML file with its editing conversation beside it, as a wireframe has
 * (`wireframe/WireframePane`): a column when it fits, a sheet when it does
 * not, and the whole screen on a phone.
 */
export const HtmlAgentDrawer = ({ children, onClose, open, pageId, unsaved }: {
  children: ReactNode
  onClose: () => void
  open: boolean
  pageId: string
  /** The person has edits of their own that are not saved yet. */
  unsaved: boolean
}) => {
  const { t } = useTranslation('knowledgeContent')
  useLocalBack({ active: open, id: 'overlay:html-agent', label: t('htmlWorkbench.agent.back'),
    onBack: onClose, priority: 40 })
  return <WorkspaceDrawer open={open} onClose={onClose} title={t('htmlWorkbench.agent.chat')}
    drawer={open ? (
      <Suspense fallback={<Skeleton className="p-4" label={t('wireframe.openingChat')} variant="feed" />}>
        <DesignConversation html pageId={pageId} onClose={onClose}
          notice={unsaved ? t('htmlWorkbench.agent.unsaved') : undefined} />
      </Suspense>
    ) : null}>
    {children}
  </WorkspaceDrawer>
}
