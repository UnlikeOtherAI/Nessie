import { useDocumentLinkShare, type ShareableDocument } from './useDocumentLinkShare'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { PageFooter } from '../../shared/PageBody'

import { pageHeaderRenderProps } from '../../shared/screen-bar-actions'
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useScreenBarLayer } from '../../../navigation/ScreenBarLayer'
import { ScreenHeader } from '../../shared/ScreenHeader'
import {
  ResponsivePageHeader, type PageHeaderAction, type PageHeaderMenuItem,
} from '../../shared/ResponsivePageHeader'
import { HeaderDocumentSharing } from './HeaderDocumentSharing'
import { SharedByLinkMark } from './SharedByLinkMark'

type KnowledgePaneProps = {
  shareDocument?: ShareableDocument
  leading?: ReactNode
  actions?: PageHeaderAction[]
  bottomActions?: PageHeaderAction[]
  bottomActionLabel?: string
  /** The rarer actions, together in one menu. A pane that has one is for making something to show: Share leads. */
  menu?: PageHeaderMenuItem[]
  /** Supporting header content; document actions use the shared floating bar. */
  below?: ReactNode
  footer?: ReactNode
  /** A standalone Documents route owns its screen-role header. */
  screen?: boolean
  /** Standalone document windows have no section menu or route Back doorway. */
  hideNavigation?: boolean
  children: ReactNode
  onBack?: () => void
  title: string
  titleAside?: ReactNode
}

// Full-width chrome for the knowledge main area. Its actions use the shared
// responsive header so a project Docs tab can collapse into More without ever
// overlapping the title or an adjacent navigation column. A hosted stage owns
// its Back action even though `KnowledgeWorkspace` deliberately passes no
// `onBack`: native iOS publishes that action into its bar, while web and
// Android render the same action in this header. The route header underneath
// the stage is retained off-screen and cannot be the visible doorway.
export const KnowledgePane = ({
  actions, below, bottomActionLabel, bottomActions, children, footer, hideNavigation = false,
  leading, menu, onBack,
  screen = false, title, titleAside, shareDocument,
}: KnowledgePaneProps) => {
  const sharing = useDocumentLinkShare(shareDocument)
  const navigate = useOpenRoute()
  const { t } = useTranslation('knowledgeContent')
  const [sharingPageId, setSharingPageId] = useState<string | null>(null)
  const headerActions = [...(actions ?? [])]
  if (sharing.action && !menu) headerActions.push(sharing.action)
  if (shareDocument) headerActions.push({
    id: 'document-sharing', icon: 'share', label: t(menu ? 'publicLinks.share' : 'publicLinks.sharing'),
    onSelect: () => setSharingPageId(shareDocument.id), primary: Boolean(menu), priority: menu ? 120 : 85,
  })
  if (menu) headerActions.push({
    compact: true, icon: 'ellipsis', id: 'document-menu', kind: 'menu', label: t('moreFileActions'),
    items: sharing.action ? [...menu, sharing.action] : menu, priority: 60, title: t('moreFileActions'),
  })
  const sharedMark = shareDocument?.sharedByLink ? <SharedByLinkMark /> : null
  // A pane publishes when it owns a route or *is* an open stage. The same component also
  // renders in a route layer — the space's root listing beneath an open
  // folder, a project's Docs tab — and publishing there would win by mount
  // order over that page's own ScreenHeader and put this title in its bar.
  //
  // The stage supplies the Back, because a pane owns its title and its actions
  // but not the way out of the stage it sits in (and on a wide layout is
  // deliberately given no `onBack` at all).
  const { back, isStage } = useScreenBarLayer()
  return (
    <div className="relative flex h-full flex-col bg-[color:var(--main)]">
      <ScreenHeader role={screen ? 'screen' : 'panel'} active={screen || isStage}
        actions={headerActions} below={sharedMark ? <>{sharedMark}{below}</> : below}
        hideNavigation={hideNavigation} leading={leading} flowOwnsBack={!screen}
        onBack={hideNavigation ? onBack : screen
          ? onBack ?? (() => void navigate('/knowledge-base'))
          : back?.onBack ?? onBack}
        backLabel={screen ? undefined : back?.label}
        title={title} titleAside={titleAside} />
      {sharing.message ? <p role="status" className="px-[var(--page-gutter)] py-2 text-sm">{sharing.message}</p> : null}
      <div className={bottomActions?.length && !footer ? 'admin-page-body min-h-0 flex-1 overflow-y-auto pb-24' : 'admin-page-body min-h-0 flex-1 overflow-y-auto'}>{children}</div>
      {footer ? <PageFooter className={bottomActions?.length ? '[--page-footer-extra-clearance:6rem]' : undefined}>
        {footer}
      </PageFooter> : null}
      {bottomActions?.length ? (
        <ResponsivePageHeader actionBar actionBarLabel={bottomActionLabel ?? t('itemActions')} {...pageHeaderRenderProps(bottomActions, navigate)} title={title} />
      ) : null}
      {shareDocument && sharingPageId === shareDocument.id ? (
        <HeaderDocumentSharing onClose={() => setSharingPageId(null)} page={shareDocument} />
      ) : null}
    </div>
  )
}
