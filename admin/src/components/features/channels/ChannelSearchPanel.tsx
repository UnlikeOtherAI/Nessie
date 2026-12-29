import { useTranslation } from 'react-i18next'
import type { useMessageSearch } from '../../../facades/messages/hooks'
import { QueryState } from '../../shared/QueryState'
import { formatClock } from './channel-feed'

interface ChannelSearchPanelProps {
  searchQuery: string
  results: ReturnType<typeof useMessageSearch>
  locating: boolean
  onChangeQuery: (value: string) => void
  onClose: () => void
  onSelectResult: (messageId: string) => void
}

// A hit may belong to the current feed, another conversation or a reply pane.
export const ChannelSearchPanel = ({
  searchQuery,
  results,
  locating,
  onChangeQuery,
  onClose,
  onSelectResult,
}: ChannelSearchPanelProps) => {
  const { t } = useTranslation(['channels', 'search'])
  return (
    <div className="border-b border-[color:var(--sep)] px-5 py-2">
      <input
        autoFocus
        aria-label={t('search.placeholder')}
        className="admin-input"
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
      {searchQuery.trim().length > 0 ? (
        <div aria-busy={locating || results.isLoading} className="mt-2 max-h-64 overflow-y-auto">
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
                className="flex w-full flex-col gap-0.5 rounded-lg px-2 py-2 text-left hover:bg-[color:var(--overlay-weak)]"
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
