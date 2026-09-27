import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { DocumentStreamTarget } from '@nessie/schemas'
import {
  useKnowledgePages,
  useKnowledgeSpace,
  useKnowledgeSpaces,
} from '../../../facades/knowledge/hooks'
import { sortFinderRows } from '../knowledge/finder/finder-sort'
import { PaginationFooter } from '../../shared/PaginationFooter'

type DocumentTargetBarProps = {
  disabled: boolean
  fileName: string
  onSelect: (input: { parentPageId: string | null; spaceId: string }) => void
  pending: boolean
  target: DocumentStreamTarget
}

/**
 * The address bar under a streaming document: the visible receipt of where the
 * file will land, and the control that changes it. Clicking it walks the same
 * spaces and folders the Finder shows (through the same facade queries, and
 * ordered by the same `sortFinderRows` — not a second definition), and picking
 * one re-aims the save before it happens or moves the page after it.
 */
export const DocumentTargetBar = ({
  disabled,
  fileName,
  onSelect,
  pending,
  target,
}: DocumentTargetBarProps) => {
  const { t } = useTranslation('channels')
  const [open, setOpen] = useState(false)
  const [browseSpaceId, setBrowseSpaceId] = useState<string | null>(null)
  const [browsePath, setBrowsePath] = useState<string[]>([])
  const spacesQuery = useKnowledgeSpaces(undefined, true, true)
  const pagesQuery = useKnowledgePages(browseSpaceId ?? undefined)
  const pages = useMemo(() => pagesQuery.data ?? [], [pagesQuery.data])

  const currentParentId = browsePath.at(-1) ?? null
  // `kind === 'folder'` is the whole test now: a folder is a real page kind,
  // not "a page that happens to have children", which used to make any
  // document with a sub-page look like a folder here.
  const folders = useMemo(
    () =>
      sortFinderRows(
        pages.filter(
          (page) => (page.parentPageId ?? null) === currentParentId && page.kind === 'folder',
        ),
        'name',
      ),
    [currentParentId, pages],
  )
  const writableSpaces = spacesQuery.items.filter((space) => space.canWrite)
  const listedBrowseSpace = spacesQuery.items.find((space) => space.id === browseSpaceId)
  const browseSpaceQuery = useKnowledgeSpace(listedBrowseSpace ? undefined : browseSpaceId ?? undefined)
  const browseSpace = listedBrowseSpace ?? browseSpaceQuery.data ?? null
  const pathTitles = browsePath.map(
    (pageId) => pages.find((page) => page.id === pageId)?.title ?? '…',
  )

  const label = [
    target.spaceName ?? (target.spaceId ? t('child.documentTarget.space') : t('child.documentTarget.choose')),
    target.parentTitle ?? null,
    fileName,
  ]
    .filter((part): part is string => Boolean(part))
    .join(' › ')

  const choose = (spaceId: string, parentPageId: string | null) => {
    if (
      !writableSpaces.some((space) => space.id === spaceId)
      && !(browseSpace?.id === spaceId && browseSpace.canWrite)
    ) return
    onSelect({ parentPageId, spaceId })
    setOpen(false)
  }

  return (
    <div className="relative min-w-0 flex-1">
      <button
        aria-expanded={open}
        aria-label={t('child.documentTarget.aria')}
        className={[
          'flex w-full min-w-0 items-center gap-2 rounded-lg border border-[color:var(--sep)]',
          'bg-[var(--overlay-weak)] px-3 py-2 text-left text-xs text-[color:var(--tx2)]',
          'transition-colors hover:bg-[color:var(--main-hover)]',
          'disabled:cursor-not-allowed disabled:opacity-60',
        ].join(' ')}
        data-testid="document-target-bar"
        disabled={disabled || pending}
        onClick={() => {
          setBrowseSpaceId(target.spaceId ?? null)
          setBrowsePath([])
          setOpen((current) => !current)
        }}
        type="button"
      >
        <span aria-hidden="true">📁</span>
        <span className="min-w-0 flex-1 truncate">{label}</span>
        <span className="flex-shrink-0 text-[color:var(--tx3)]">
          {pending ? t('child.documentTarget.moving') : t('child.documentTarget.change')}
        </span>
      </button>

      {open ? (
        <div
          className={[
            'absolute bottom-full left-0 z-10 mb-2 max-h-80 w-full overflow-y-auto rounded-lg',
            'border border-[color:var(--sep)] bg-[var(--panel)] p-2 shadow-2xl',
          ].join(' ')}
          data-testid="document-target-picker"
        >
          {browseSpaceId === null ? (
            <>
              <p className="px-2 py-1 text-[0.6875rem] uppercase text-[color:var(--tx3)]">
                {t('child.documentTarget.spaces')}
              </p>
              {writableSpaces.map((space) => (
                <button
                  className="block w-full truncate rounded px-2 py-1.5 text-left text-xs text-[var(--tx)] hover:bg-[var(--overlay)]"
                  key={space.id}
                  onClick={() => {
                    setBrowseSpaceId(space.id)
                    setBrowsePath([])
                  }}
                  type="button"
                >
                  {space.name}
                </button>
              ))}
              {writableSpaces.length === 0 ? (
                <p className="px-2 py-2 text-xs text-[color:var(--tx3)]">
                  {t('child.documentTarget.noSpaces')}
                </p>
              ) : null}
              <PaginationFooter
                canNext={spacesQuery.canNext}
                canPrevious={spacesQuery.canPrevious}
                className="mx-2"
                hideWhenSinglePage
                label={spacesQuery.label}
                onPageChange={spacesQuery.onPageChange}
                onPageSizeChange={spacesQuery.onPageSizeChange}
                page={spacesQuery.page}
                pageCount={spacesQuery.pageCount}
                pageSize={spacesQuery.pageSize}
              />
            </>
          ) : (
            <>
              <div className="flex items-center gap-1 px-2 py-1 text-[0.6875rem] text-[color:var(--tx3)]">
                <button
                  className="hover:text-[var(--tx)]"
                  onClick={() => {
                    setBrowseSpaceId(null)
                    setBrowsePath([])
                  }}
                  type="button"
                >
                  {t('child.documentTarget.spaces')}
                </button>
                <span aria-hidden="true">›</span>
                <button
                  className="truncate hover:text-[var(--tx)]"
                  onClick={() => setBrowsePath([])}
                  type="button"
                >
                  {browseSpace?.name ?? t('child.documentTarget.space')}
                </button>
                {pathTitles.map((title, index) => (
                  <span className="flex items-center gap-1" key={browsePath[index]}>
                    <span aria-hidden="true">›</span>
                    <button
                      className="truncate hover:text-[var(--tx)]"
                      onClick={() => setBrowsePath(browsePath.slice(0, index + 1))}
                      type="button"
                    >
                      {title}
                    </button>
                  </span>
                ))}
              </div>

              {folders.map((folder) => (
                <div className="flex items-center gap-1" key={folder.id}>
                  <button
                    className="min-w-0 flex-1 truncate rounded px-2 py-1.5 text-left text-xs text-[var(--tx)] hover:bg-[var(--overlay)]"
                    onClick={() => setBrowsePath([...browsePath, folder.id])}
                    type="button"
                  >
                    📁 {folder.title}
                  </button>
                  {browseSpace?.canWrite ? (
                    <button
                      className="flex-shrink-0 rounded px-2 py-1 text-[0.6875rem] text-[color:var(--tx3)] hover:bg-[var(--overlay)] hover:text-[var(--tx)]"
                      onClick={() => choose(browseSpaceId, folder.id)}
                      type="button"
                    >
                      {t('child.documentTarget.saveHere')}
                    </button>
                  ) : null}
                </div>
              ))}
              {folders.length === 0 && !pagesQuery.isLoading ? (
                <p className="px-2 py-2 text-xs text-[color:var(--tx3)]">
                  {t('child.documentTarget.noFolders')}
                </p>
              ) : null}

              {browseSpace?.canWrite ? (
                <button
                  className={[
                    'mt-1 block w-full rounded bg-[var(--accent-soft)] px-2 py-1.5 text-xs',
                    'font-semibold text-[var(--thinking)] hover:bg-[color:var(--main-hover)]',
                  ].join(' ')}
                  onClick={() => choose(browseSpaceId, currentParentId)}
                  type="button"
                >
                  {t('child.documentTarget.saveIn', { name: pathTitles.at(-1) ?? browseSpace.name })}
                </button>
              ) : (
                <p className="px-2 py-2 text-xs text-[color:var(--tx3)]">
                  {t('child.documentTarget.lostAccess')}
                </p>
              )}
            </>
          )}
        </div>
      ) : null}
    </div>
  )
}
