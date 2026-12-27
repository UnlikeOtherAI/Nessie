import { useEffect, useRef, type MouseEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { useHref } from 'react-router-dom'
import { useAgentDocuments } from '../../../../facades/agents/hooks'
import { useChannelFiles } from '../../../../facades/channels/files'
import type { AgentRecord, ChannelRecord } from '../../../../lib/api-client'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { useAuthSession } from '../../../../providers/AuthSessionProvider'
import { Icon } from '../../../primitives/icons'
import { useAttachmentViewer } from '../../../shared/AttachmentViewer'
import { PaginationFooter } from '../../../shared/PaginationFooter'
import { QueryState } from '../../../shared/QueryState'
import { agentDocumentsPath, hasDocumentsHome } from './channel-files-doorway'
import { ChannelFileTile } from './ChannelFileTile'
import { ChannelFilesSkeleton, FILES_GRID, FILES_PANE } from './ChannelFilesSkeleton'

/** The way to the agent's documents: a link in name and behaviour, opened through the navigation framework. */
const AgentDocumentsLink = ({ label, to }: { label: string; to: string }) => {
  const href = useHref(to)
  const navigate = useOpenRoute()
  const open = (event: MouseEvent<HTMLAnchorElement>) => {
    // A modified click is the browser's: a new tab, a new window, a download.
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    void navigate(to)
  }
  return (
    <a
      className={[
        'ml-auto inline-flex min-h-11 items-center gap-1 text-sm text-[color:var(--lnk)]',
        'underline-offset-2 hover:underline',
      ].join(' ')}
      data-testid="channel-files-agent-documents"
      href={href}
      onClick={open}
    >
      {label}
      <Icon name="chevronRight" size="sm" />
    </a>
  )
}

/**
 * A conversation's Files tab: every file sent in it, by people and by agents,
 * newest first, as a grid of tiles that open the shared viewer.
 *
 * In a direct conversation with an agent the grid covers all of that
 * conversation's threads, and the top line says so, because a tile carries no
 * date or sender to tell it by. Where the conversation is with one agent whose
 * documents this reader may open, the same line links to them.
 */
export const ChannelFilesPanel = ({
  agent,
  channel,
}: {
  /** The one agent this conversation is with, when there is one. */
  agent: AgentRecord | null
  channel: ChannelRecord | null
}) => {
  const { t } = useTranslation('channels')
  const { t: common } = useTranslation('common')
  const { token } = useAuthSession()
  const files = useChannelFiles(channel?.id)
  const viewer = useAttachmentViewer(token)
  const keepsDocuments = Boolean(agent && hasDocumentsHome(agent))
  const documents = useAgentDocuments(keepsDocuments ? agent?.id : undefined)
  // Another agent's answer, kept on screen while this one's loads, decides nothing here.
  const documentsPath = agent && !documents.isPlaceholderData ? agentDocumentsPath(agent, documents.data) : null
  const withAgentAlone = Boolean(agent && channel?.type === 'dm' && !channel.isGroupDm && !channel.dmUserId)

  // A new page starts at its first tile, not where the pager was pressed.
  const top = useRef<HTMLElement>(null)
  const shownPage = useRef(files.page)
  useEffect(() => {
    if (shownPage.current === files.page) return
    shownPage.current = files.page
    top.current?.scrollIntoView({ block: 'start' })
  }, [files.page])

  const loading = files.query.isPending
  const empty = !loading && files.items.length === 0 && !files.canNext && !files.canPrevious
  // A failed forward read has no trustworthy count or next cursor. Previous
  // still works because it retraces the pages we visited, held in the URL.
  const canNext = !files.query.isError && files.canNext

  return (
    <section
      aria-label={t('tabs.files')}
      className={FILES_PANE}
      data-testid="channel-files-panel"
      ref={top}
    >
      {/* Held open while the first page or the documents read loads, so nothing
          drops when the caption or the link arrives. */}
      {loading || files.items.length > 0 || documentsPath || (keepsDocuments && documents.isPending) ? (
        <div className="flex min-h-11 flex-wrap items-center gap-x-4">
          {files.items.length > 0 ? (
            <p className="py-2 text-sm text-[color:var(--tx2)]" data-testid="channel-files-caption">
              {withAgentAlone && agent ? t('files.captionWithAgent', { name: agent.name }) : t('files.caption')}
            </p>
          ) : null}
          {documentsPath && agent ? (
            <AgentDocumentsLink label={t('files.agentDocuments', { name: agent.name })} to={documentsPath} />
          ) : null}
        </div>
      ) : null}

      {loading ? <ChannelFilesSkeleton label={common('loading')} /> : (
        <QueryState
          emptyLabel={withAgentAlone && agent ? t('files.emptyWithAgent', { name: agent.name }) : t('files.empty')}
          errorLabel={t('files.loadError')}
          isEmpty={empty}
          loadingLabel={common('loading')}
          query={{ isError: files.query.isError, isLoading: false, refetch: files.query.refetch }}
        >
          {() => (
            <ul className={FILES_GRID} data-testid="channel-files-grid">
              {files.items.map((file) => (
                <li className="min-w-0" key={file.id}>
                  <ChannelFileTile file={file} onOpen={viewer.openAttachment} token={token} />
                </li>
              ))}
            </ul>
          )}
        </QueryState>
      )}
      {!loading && (canNext || files.canPrevious) ? (
        <PaginationFooter
          canNext={canNext}
          canPrevious={files.canPrevious}
          className="mt-4"
          label={files.query.isError ? '' : files.label}
          onPageChange={files.onPageChange}
          onPageSizeChange={files.onPageSizeChange}
          page={files.page}
          pageCount={files.pageCount}
          pageSize={files.pageSize}
          positionLabel={t('child.webSearch.pageNumber', { page: files.page + 1 })}
          showPageSize={false}
        />
      ) : null}
      {viewer.attachmentViewer}
    </section>
  )
}
