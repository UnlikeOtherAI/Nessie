import { useState } from 'react'
import { KNOWLEDGE_ICONS, KnowledgeGlyph } from '../knowledge-icons'
import { useTranslation } from 'react-i18next'
import { useKnowledgeBacklinks } from '../../../../facades/knowledge/backlinks-hooks'
import { useDocumentLinkedTickets } from '../../../../facades/knowledge/task-document-links'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { SectionLabel } from '../../../primitives/SectionLabel'
import { statusLabel } from '../../projects/kanban/kanban-config'
import { useKnowledge } from '../KnowledgeProvider'

const SectionHeader = ({
  count,
  expanded,
  label,
  onToggle,
}: {
  count: string
  expanded: boolean
  label: string
  onToggle: () => void
}) => (
  <button
    aria-expanded={expanded}
    className="flex w-full items-center justify-between rounded-md px-1 py-2 text-left hover:bg-[var(--overlay-weak)]"
    onClick={onToggle}
    type="button"
  >
    <SectionLabel size="2xs">{label} ({count})</SectionLabel>
    <KnowledgeGlyph className="h-3 w-3 text-[color:var(--tx3)]" icon={expanded ? KNOWLEDGE_ICONS.chevronDown : KNOWLEDGE_ICONS.chevronRight} />
  </button>
)

const rowClass = 'rounded-md px-2 py-1.5 text-left hover:bg-[var(--overlay-weak)]'

// "Linked tickets" are the tickets whose Documents link this page; each opens
// on its board, and Back returns here. Only tickets the reader can open
// arrive, so the count says "+" rather than a total when more exist.
const LinkedTickets = ({ linked }: { linked: ReturnType<typeof useDocumentLinkedTickets> }) => {
  const { t } = useTranslation('knowledgeContent')
  const { t: tp } = useTranslation('projects')
  const navigate = useOpenRoute()
  const [open, setOpen] = useState(false)
  if (linked.tickets.length === 0) return null
  return (
    <>
      <SectionHeader
        count={`${linked.tickets.length}${linked.hasNextPage ? '+' : ''}`}
        expanded={open}
        label={t('linkedTickets')}
        onToggle={() => setOpen((value) => !value)}
      />
      {open ? (
        <div className="flex flex-col gap-1 pb-2" data-testid="document-linked-tickets">
          {linked.tickets.map((ticket) => (
            <button
              className={rowClass}
              key={ticket.taskId}
              onClick={() => void navigate(
                `/projects/${ticket.projectId}/board?task=${encodeURIComponent(ticket.taskId)}`)}
              type="button"
            >
              <div className="text-sm text-[color:var(--tx)]">{ticket.title || t('untitledTicket')}</div>
              <div className="text-xs text-[color:var(--tx3)]">{statusLabel(ticket.status, tp)}</div>
            </button>
          ))}
          {linked.hasNextPage ? (
            <button
              className="self-start rounded-md px-2 py-1 text-xs text-[color:var(--lnk)] hover:underline"
              disabled={linked.isFetchingNextPage}
              onClick={() => void linked.fetchNextPage()}
              type="button"
            >
              {t('showMoreTickets')}
            </button>
          ) : null}
        </div>
      ) : null}
    </>
  )
}

// "Linked from" shows pages that explicitly link to this page, and "Linked
// tickets" the tickets that link it. Both are collapsed by default; an empty
// section takes no space.
export const BacklinksPanel = ({ pageId }: { pageId: string }) => {
  const { t } = useTranslation('knowledgeContent')
  const { openPageDeepLink } = useKnowledge()
  const backlinksQuery = useKnowledgeBacklinks(pageId)
  const linked = useDocumentLinkedTickets(pageId)
  const [backlinksOpen, setBacklinksOpen] = useState(false)

  if (backlinksQuery.isLoading || linked.isLoading) return null

  const backlinks = backlinksQuery.data ?? []
  if (backlinks.length === 0 && linked.tickets.length === 0) return null

  return (
    <div className="mt-8 border-t border-[color:var(--sep)] pt-2" data-testid="document-backlinks">
      {backlinks.length > 0 ? (
        <>
          <SectionHeader
            count={String(backlinks.length)}
            expanded={backlinksOpen}
            label={t('linkedFrom')}
            onToggle={() => setBacklinksOpen((value) => !value)}
          />
          {backlinksOpen ? (
            <div className="flex flex-col gap-1 pb-2">
              {backlinks.map((hit) => (
                <button
                  className={rowClass}
                  key={hit.pageId}
                  onClick={() => openPageDeepLink({ spaceId: hit.spaceId, pageId: hit.pageId })}
                  type="button"
                >
                  <div className="text-sm text-[color:var(--tx)]">{hit.title}</div>
                  {hit.snippet ? (
                    <div className="text-xs text-[color:var(--tx3)]">{hit.snippet}</div>
                  ) : null}
                </button>
              ))}
            </div>
          ) : null}
        </>
      ) : null}
      <LinkedTickets linked={linked} />
    </div>
  )
}
