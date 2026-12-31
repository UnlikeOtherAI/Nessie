import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useLocation, useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { FILE_PAGE_FIELDS, useChannelFiles } from '../../../../facades/channels/files'
import type { AgentRecord, ChannelRecord } from '../../../../lib/api-client'
import { conversationFileMessagePath } from '../../../../lib/conversation-navigation'
import { useOverlayLayerCovered } from '../../../../navigation/overlay-layer'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { useTabParam } from '../../../../navigation/useTabParam'
import { useAuthSession } from '../../../../providers/AuthSessionProvider'
import { TabBar } from '../../../primitives/TabBar'
import { useAttachmentViewer } from '../../../shared/AttachmentViewer'
import { PaginationFooter } from '../../../shared/PaginationFooter'
import { QueryState } from '../../../shared/QueryState'
import { createVisitMemory } from '../../../../navigation/visit-memory'
import { usePageContentVisible } from '../../../shared/PageArrival'
import { AgentDocumentsLink } from './AgentDocumentsLink'
import { ChannelFileTile, fileOrigin } from './ChannelFileTile'
import { ChannelFilesSkeleton, FILES_GRID, FILES_PANE } from './ChannelFilesSkeleton'

const FILE_VIEWS = ['all', 'thread'] as const
const selections = createVisitMemory<string>()

/**
 * A conversation's Files tab: every file sent in it, by people and by agents,
 * newest first, as a grid of tiles that open the shared viewer.
 *
 * A named conversation can narrow the list before the server paginates it.
 * An agent's own documents remain separate from the files sent in chat.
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
  const { threadId } = useParams()
  const [view, setView] = useTabParam('files-view', FILE_VIEWS, 'all', { clears: FILE_PAGE_FIELDS })
  const currentChat = Boolean(threadId && view === 'thread')
  const files = useChannelFiles(channel?.id, currentChat ? threadId : undefined)
  const navigate = useOpenRoute()
  const { key } = useLocation()
  const covered = useOverlayLayerCovered()
  const visible = usePageContentVisible()
  const [focusId, setFocusId] = useState<string>()
  useLayoutEffect(() => {
    setFocusId(covered ? undefined : selections.get(key))
  }, [covered, key])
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
      {threadId || loading || files.items.length > 0 || agent ? (
        <div className="flex min-h-11 flex-wrap items-center gap-x-4">
          {threadId ? (
            <TabBar
              ariaLabel={t('tabs.files')}
              items={[
                { value: 'all', label: t('files.allChats') },
                { value: 'thread', label: t('files.thisChat') },
              ]}
              onChange={setView}
              role="radiogroup"
              size="sm"
              value={view}
            />
          ) : files.items.length > 0 ? (
            <p className="py-2 text-sm text-[color:var(--tx2)]" data-testid="channel-files-caption">
              {withAgentAlone && agent ? t('files.captionWithAgent', { name: agent.name }) : t('files.caption')}
            </p>
          ) : null}
          {agent ? <div className="ml-auto"><AgentDocumentsLink agent={agent} /></div> : null}
        </div>
      ) : null}

      {loading ? <ChannelFilesSkeleton label={common('loading')} /> : (
        <QueryState
          emptyLabel={!currentChat && withAgentAlone && agent
            ? t('files.emptyWithAgent', { name: agent.name }) : t('files.empty')}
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
                  <ChannelFileTile
                    file={file}
                    onOpen={(item) => {
                      selections.remember(key, item.id)
                      viewer.openAttachment(item)
                    }}
                    restoreFocus={visible && focusId === file.id}
                    token={token}
                  />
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
