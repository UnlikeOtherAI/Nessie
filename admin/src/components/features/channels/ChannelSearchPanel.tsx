import { Icon } from '../../primitives/icons'
import { ChannelActionButton } from '../../shared/interface/ChannelActionButton'
import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import type { useMessageSearch } from '../../../facades/messages/hooks'
import { QueryState } from '../../shared/QueryState'
import { formatClock } from './channel-feed'

interface ChannelSearchPanelProps {
  searchQuery: string
  returnId?: string
  results: ReturnType<typeof useMessageSearch>
  locating: boolean
  onChangeQuery: (value: string) => void
  onClose: () => void
  onSelectResult: (messageId: string) => void
}

// A hit may belong to the current feed, another conversation or a reply pane.
export const ChannelSearchPanel = ({
  searchQuery,
  returnId,
  results,
  locating,
  onChangeQuery,
  onClose,
  onSelectResult,
}: ChannelSearchPanelProps) => {
  const { t } = useTranslation(['channels', 'search', 'common'])
  const returnToHit = useCallback((node: HTMLButtonElement | null) => {
    if (!node) return
    node.focus({ preventScroll: true })
    node.scrollIntoView({ block: 'nearest' })
  }, [])
  return (
    <div className="border-b border-[color:var(--sep)] px-4 py-2">
      <div className="flex min-w-0 items-center gap-2">
        <input
          autoFocus={!returnId}
          aria-label={t('search.placeholder')}
          className="admin-input min-w-0 flex-1"
          onChange={(event) => onChangeQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Escape' && !event.nativeEvent.isComposing && event.keyCode !== 229) {
              event.preventDefault()
              event.stopPropagation()
              onClose()
            }
          }}
          placeholder={t('search.placeholder')}
          type="text"
          value={searchQuery}
        />
        <ChannelActionButton
          type="button"
          className="inline-flex size-11 shrink-0 items-center justify-center rounded-lg text-[color:var(--tx2)] hover:bg-[color:var(--overlay-weak)]"
          onClick={onClose}
          aria-label={t('common:close')}
        >
          <Icon name="x" size="sm" />
        </ChannelActionButton>
      </div>
      {searchQuery.trim().length > 0 ? (
        <div aria-busy={locating || results.isLoading} className="mt-2 max-h-[min(42dvh,26rem)] overflow-y-auto">
          <QueryState
            className="px-1 py-2"
            emptyLabel={t('search.noMatches')}
            errorLabel={t('search:searchFailed')}
            isEmpty={!results.data?.length}
            loadingLabel={t('search:searching')}
            query={results}
          >
            {() => results.data?.map((result) => (
              <button
                disabled={locating}
                key={result.id}
                ref={result.id === returnId ? returnToHit : undefined}
                className="flex w-full flex-col gap-0.5 rounded-lg px-2 py-2 text-left hover:bg-[color:var(--overlay-weak)] focus:bg-[color:var(--overlay-weak)]"
                onClick={() => void onSelectResult(result.id)}
                type="button"
              >
                <span className="flex items-center gap-2 text-xs text-[color:var(--tx3)]">
                  <span className="font-semibold text-[color:var(--tx2)]">
                    {result.authorName}
                  </span>
                  #{result.channelLabel} · {formatClock(result.createdAt)}
                </span>
                <span className="truncate text-sm text-[color:var(--tx)]">
                  {result.snippet}
                </span>
              </button>
            ))}
          </QueryState>
        </div>
      ) : null}
    </div>
  )
}
