import { useTranslation } from 'react-i18next'

import { useKnowledgeBacklinks } from '../../../../facades/knowledge/backlinks-hooks'
import { SectionLabel } from '../../../primitives/SectionLabel'
import { useKnowledge } from '../KnowledgeProvider'

/**
 * The pages that link this page by a wikilink, as the knowledge owner reads
 * them (admitted server-side). They are page-to-page links, not the Related
 * groups of a document, so they keep their own reader; there is no count and
 * an empty list takes no space.
 */
export const LinkedFromPages = ({ pageId }: { pageId: string }) => {
  const { t } = useTranslation('knowledgeContent')
  const { openPageDeepLink } = useKnowledge()
  const backlinks = useKnowledgeBacklinks(pageId).data ?? []
  if (backlinks.length === 0) return null
  return (
    <section className="grid gap-0.5 border-t border-[color:var(--sep)] pt-2" data-testid="document-backlinks">
      <SectionLabel size="2xs">{t('linkedFrom')}</SectionLabel>
      {backlinks.map((hit) => (
        <button
          className="rounded-md px-2 py-1.5 text-left hover:bg-[var(--overlay-weak)]"
          key={hit.pageId}
          onClick={() => openPageDeepLink({ spaceId: hit.spaceId, pageId: hit.pageId })}
          type="button"
        >
          <div className="text-sm text-[color:var(--tx)]">{hit.title}</div>
          {hit.snippet ? <div className="text-xs text-[color:var(--tx3)]">{hit.snippet}</div> : null}
        </button>
      ))}
    </section>
  )
}
