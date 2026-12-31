import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router-dom'
import { Button } from '../components/primitives/Button'
import { Notice } from '../components/primitives/Notice'
import { useKnowledgePageDeepLink } from '../components/features/knowledge/useKnowledgePageDeepLink'
import { KnowledgeWorkspace } from '../components/features/knowledge/KnowledgeWorkspace'

/**
 * The Knowledge section's one page. Every route under `/knowledge-base` lands
 * here and says which root row is open; the Finder is the same component
 * either way, so a sibling swap is a selection change rather than a remount.
 *
 * There is no `ScreenHeader` here. The Finder's root column *is* the screen —
 * `ColumnBrowserColumn screen` renders the `h1` and the toolbar — which is
 * what lets the column carry the actions on both layouts instead of a header
 * above it carrying them on one.
 */
export const KnowledgeBasePage = () => {
  // Deep link from elsewhere (an approval's "Open page" link, a search result,
  // a DeepWater research run's native Knowledge document) — shared with the
  // project Docs tab, which accepts the same `?spaceId=&pageId=` params.
  const { pathname } = useLocation()
  const { t } = useTranslation('knowledgeContent')
  const { t: common } = useTranslation('common')
  const failure = useKnowledgePageDeepLink(pathname === '/knowledge-base/shared-with-me')

  return (
    <div className="flex h-full flex-col">
      {failure ? (
        <Notice className="m-3 flex items-center justify-between gap-3" role="alert" tone="warning">
          {failure.missing ? t('documentMissing') : t('documentLoadError')}
          {!failure.missing ? <Button compact onClick={failure.retry} variant="secondary">{common('retry')}</Button> : null}
        </Notice>
      ) : null}
      <div className="min-h-0 flex-1">
        <KnowledgeWorkspace />
      </div>
    </div>
  )
}
