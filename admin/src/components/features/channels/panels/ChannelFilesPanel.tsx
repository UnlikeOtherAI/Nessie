import { useEffect, useRef } from 'react'
import { useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useChannelFiles } from '../../../../facades/channels/files'
import type { AgentRecord, ChannelRecord } from '../../../../lib/api-client'
import { conversationFileMessagePath } from '../../../../lib/conversation-navigation'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { useAuthSession } from '../../../../providers/AuthSessionProvider'
import { useAttachmentViewer } from '../../../shared/AttachmentViewer'
import { PaginationFooter } from '../../../shared/PaginationFooter'
import { QueryState } from '../../../shared/QueryState'
import { AgentDocumentsLink } from './AgentDocumentsLink'
import { ChannelFileTile, fileOrigin } from './ChannelFileTile'
import { ChannelFilesSkeleton, FILES_GRID, FILES_PANE } from './ChannelFilesSkeleton'

/**
 * A conversation's Files tab: every file sent in it, by people and by agents,
 * newest first, as a grid of tiles that open the shared viewer.
 *
 * In a direct conversation with an agent the grid covers all of that
 * conversation's threads. Where the conversation is with one agent whose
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
  const { t, i18n } = useTranslation('channels')
  const { t: common } = useTranslation('common')
  const { token } = useAuthSession()
  const files = useChannelFiles(channel?.id)
  const navigate = useOpenRoute()
  const { key } = useLocation()
  const viewer = useAttachmentViewer(token, {
    description: (attachment, close) => {
      const file = files.items.find(row => row.id === attachment.id)
      if (!channel || !file) return null
      const { context, time } = fileOrigin(file, i18n.language)
      const openMessage = () => {
        close()
        void navigate(conversationFileMessagePath(channel.id, file), { state: { interfaceChatOriginKey: key } })
      }
      return (
        <div className="flex min-w-0 flex-wrap items-center gap-x-4">
          <span className="min-w-0 break-words text-[color:var(--tx2)]">{[context, time].filter(Boolean).join(' · ')}</span>
          <button className="ml-auto min-h-11 text-[color:var(--lnk)] hover:underline" onClick={openMessage} type="button">
            {t('waitingCard.jump')}
          </button>
        </div>
      )
    },
  })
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
      {loading || files.items.length > 0 || agent ? (
        <div className="flex min-h-11 flex-wrap items-center gap-x-4">
          {files.items.length > 0 ? (
            <p className="py-2 text-sm text-[color:var(--tx2)]" data-testid="channel-files-caption">
              {withAgentAlone && agent ? t('files.captionWithAgent', { name: agent.name }) : t('files.caption')}
            </p>
          ) : null}
          {agent ? <div className="ml-auto"><AgentDocumentsLink agent={agent} /></div> : null}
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
          {() => files.items.length === 0 ? (
            <p className="py-6 text-sm text-[color:var(--tx2)]">{t('files.emptyPage')}</p>
          ) : (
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
