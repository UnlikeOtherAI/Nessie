import { Fragment, useState } from 'react'
import { ApiClientError } from '@nessie/client-core'
import { KNOWLEDGE_ICONS, KnowledgeGlyph } from './knowledge-icons'
import { useTranslation } from 'react-i18next'
import { useArchiveEntries, useArchiveEntryText } from '../../../facades/knowledge/file-hooks'
import { QueryState } from '../../shared/QueryState'
import { Row, RowList } from '../../shared/RowList'
import { knowledgeIconForFilename } from './knowledge-icons'

const formatBytes = (n: number): string => {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / (1024 * 1024)).toFixed(1)} MB`
}

const depthOf = (name: string): number => name.replace(/\/$/, '').split('/').length - 1
const leafName = (name: string): string => name.replace(/\/$/, '').split('/').pop() || name
const compareEntries = (a: { name: string; isDirectory: boolean },
  b: { name: string; isDirectory: boolean }): number => {
  const left = a.name.replace(/\/$/, '').split('/')
  const right = b.name.replace(/\/$/, '').split('/')
  for (let index = 0; index < Math.min(left.length, right.length); index += 1) {
    if (left[index] === right[index]) continue
    const leftFolder = index < left.length - 1 || a.isDirectory
    const rightFolder = index < right.length - 1 || b.isDirectory
    if (leftFolder !== rightFolder) return leftFolder ? -1 : 1
    return (left[index] ?? '').localeCompare(right[index] ?? '')
  }
  return left.length - right.length
}

type ArchiveContentsProps = { pageId: string; versionId: string }

// Browse archive entries in a dialog without adding them to the Documents tree.
export const ArchiveContents = ({ pageId, versionId }: ArchiveContentsProps) => {
  const { t } = useTranslation('knowledgeContent')
  const listing = useArchiveEntries(pageId, versionId)
  const [openPath, setOpenPath] = useState<string | null>(null)
  const entryText = useArchiveEntryText(pageId, versionId, openPath)

  return (
    <div className="overflow-hidden rounded-lg border border-[color:var(--sep)]">
      <QueryState
        className="py-12"
        emptyLabel={listing.data?.tooLarge
          ? t('archiveTooLarge')
          : undefined}
        errorLabel={listing.error instanceof ApiClientError && listing.error.code === 'ARCHIVE_TOO_LARGE'
          ? t('archiveTooLarge') : t('archiveReadError')}
        isEmpty={Boolean(listing.data?.tooLarge)}
        loadingLabel={t('readingArchive')}
        query={{
          isError: listing.isError || (!listing.isLoading && !listing.data),
          isLoading: listing.isLoading,
          refetch: listing.refetch,
        }}
      >
        {() => {
          // QueryState only calls this once `isError` is false, and `isError`
          // above already covers "not loading and no data" — so this is
          // unreachable in practice, but `data` still needs narrowing here.
          if (!listing.data) return null
          const entries = [...listing.data.entries].sort(compareEntries)

          return (
            <>
              <div>
                <RowList>
                  {entries.map((entry) => {
                    const isOpen = openPath === entry.name
                    return (
                      <Fragment key={entry.name}>
                        <Row
                          ariaExpanded={entry.isText ? isOpen : undefined}
                          ariaLabel={entry.isText
                            ? t('previewArchiveEntry', { title: leafName(entry.name) }) : undefined}
                          depth={depthOf(entry.name)}
                          leading={
                            <KnowledgeGlyph
                              className="h-3.5 w-3.5 text-[color:var(--tx3)]"
                              fixedWidth
                              icon={entry.isDirectory ? KNOWLEDGE_ICONS.folder : knowledgeIconForFilename(entry.name)}
                            />
                          }
                          onClick={entry.isText ? () => setOpenPath(isOpen ? null : entry.name) : undefined}
                          size="finder"
                          title={leafName(entry.name)}
                          trailing={
                            !entry.isDirectory ? (
                              <span className="flex items-center gap-2 text-xs text-[color:var(--tx3)]">
                                {entry.isText ? <span>{isOpen ? t('hidePreview') : t('preview')}</span> : null}
                                <span>{formatBytes(entry.size)}</span>
                              </span>
                            ) : undefined
                          }
                        />
                        {isOpen ? (
                          <li className="border-b border-[color:var(--sep)] px-4 pb-3">
                            <QueryState
                              className="py-0"
                              errorLabel={t('previewUnavailable')}
                              loadingLabel={t('loading')}
                              query={entryText}
                            >
                              {() => {
                                const lines = entryText.data?.text.split('\n') ?? []
                                return <pre className={[
                                  'whitespace-pre-wrap break-words rounded-md border border-[color:var(--sep)]',
                                  'bg-[color:var(--sb)] p-3 font-mono text-xs leading-relaxed text-[color:var(--tx)]',
                                ].join(' ')}>
                                  {lines.slice(0, 80).join('\n')}
                                  {entryText.data?.truncated || lines.length > 80
                                    ? `\n\n${t('previewTruncated')}` : ''}
                                </pre>
                              }}
                            </QueryState>
                          </li>
                        ) : null}
                      </Fragment>
                    )
                  })}
                </RowList>
              </div>
            </>
          )
        }}
      </QueryState>
    </div>
  )
}
