import type { ReactNode } from 'react'
import { KnowledgeGlyph } from '../knowledge-icons'
import { useTranslation } from 'react-i18next'
import i18n from '../../../../i18n/i18n'
import type { KnowledgeItemInfo } from '@nessie/schemas'
import { ActorName, useActorNames } from '../../../shared/ActorName'
import { Dialog } from '../../../shared/Dialog'
import { QueryState } from '../../../shared/QueryState'
import {
  familyForFilename,
  type FileFamily,
} from '../../../shared/file-icons'
import { formatBytes } from '../../../../lib/upload-xhr'
import { knowledgeIconForFamily } from '../knowledge-icons'
import { usePageInfo, useSpaceInfo } from '../../../../facades/knowledge/finder-hooks'
import { useDocumentPublicLink } from '../../../../facades/knowledge/public-links'
import { publicLinkOpens } from '../DocumentPublicLinkSection'
import {
  personalReadout,
  projectReadout,
  agentReadout,
  sharedToMeReadout,
  spaceReadout,
} from './sharing-copy'
import { finderFamilyLabel } from './finder-sort'
import { indexingCopy } from './indexing-copy'
import { finderText } from './finder-text'

/**
 * Get Info (menus-and-dialogs.md §3): how big this is *including everything
 * inside it*, where it lives, whether it is searchable, and who can see it.
 *
 * A `Dialog`, not a `Sheet`: Get Info is a glance you dismiss, with no edit in
 * it. Counts and bytes come from one bounded recursive walk. When the page
 * summary names an existing link, check whether it currently opens before
 * adding the link to the audience summary.
 */

export type GetInfoTarget =
  | { kind: 'page'; pageId: string; title: string; sharedByLink?: boolean }
  | { kind: 'space'; spaceId: string; title: string }

type GetInfoDialogProps = {
  onClose: () => void
  /** Opens the sharing surface for this item; absent where there is none. */
  onSharing?: (info: KnowledgeItemInfo) => void
  onRetryIndexing?: () => void
  /** Browse to one of the segments of the "Where" line. */
  onBrowseHome?: (input: { spaceId: string; folderId: string | null }) => void
  onOpenTicket?: (taskId: string, projectId: string) => void
  open: boolean
  target: GetInfoTarget
}

const formatDateTime = (value: string): string => {
  const at = Date.parse(value)
  return Number.isFinite(at) ? new Date(at).toLocaleString(i18n.language) : value
}

const bytes = (value: string): string => formatBytes(Number(value))

/** "Folder", "PDF document", "Your documents" — what a person calls the thing. */
const familyOf = (info: KnowledgeItemInfo): FileFamily => {
  if (info.kind === 'folder' || info.kind === 'space') return 'folder'
  if (info.kind === 'document') return 'document'
  if (info.kind === 'package') return 'wireframe'
  // Never `familyForFilename`: a spreadsheet page is titled "Q3 Forecast", not
  // "Q3 Forecast.xlsx", so reading its name would file it under "File".
  if (info.kind === 'spreadsheet') return 'spreadsheet'
  return familyForFilename(info.title)
}

const kindLabel = (info: KnowledgeItemInfo): string => {
  if (info.target === 'space') {
    switch (info.home.rootKind) {
      case 'personal': return finderText('kindYourDocuments', 'Your documents')
      case 'project': return finderText('kindProjectFolder', 'Project folder')
      case 'agent': return finderText('kindAgentDocuments', 'Agent documents')
      default: return finderText('kindSharedFolder', 'Shared folder')
    }
  }
  return finderFamilyLabel(familyOf(info))
}

const contains = (info: KnowledgeItemInfo): string | null => {
  if (info.kind !== 'folder' && info.kind !== 'space') return null
  const { documents, files, folders, spreadsheets } = info.counts
  const parts = [
    folders > 0 ? finderText(folders === 1 ? 'countFolders_one' : 'countFolders_other', '{{count}} folders', { count: folders }) : null,
    documents > 0 ? finderText(documents === 1 ? 'countDocuments_one' : 'countDocuments_other', '{{count}} documents', { count: documents }) : null,
    spreadsheets > 0
      ? finderText(spreadsheets === 1 ? 'countSpreadsheets_one' : 'countSpreadsheets_other', '{{count}} spreadsheets', { count: spreadsheets })
      : null,
    files > 0 ? finderText(files === 1 ? 'countFiles_one' : 'countFiles_other', '{{count}} files', { count: files }) : null,
  ].filter(Boolean)
  const body = parts.length === 0 ? finderText('nothingYet', 'Nothing yet') : parts.join(', ')
  // A capped walk is a lower bound, and a number that might be wrong has to
  // say so where it is read, not in a tooltip.
  return info.truncated ? `${body} (${finderText('countedUpTo', 'counted up to 10,000 items')})` : body
}

/**
 * The Search row. One item gets the row glyph's own sentence
 * (`indexing-copy.ts`); a folder gets the triple, because "Indexing…" over a
 * folder of 400 files would be true of one of them.
 */
const searchLine = (info: KnowledgeItemInfo): string | null => {
  if (info.kind === 'folder' || info.kind === 'space') {
    const { indexed, notIndexed, pending } = info.indexing
    if (indexed + notIndexed + pending === 0) return null
    return finderText('searchAggregate', '{{indexed}} searchable, {{pending}} indexing, {{notIndexed}} not indexed', { indexed, pending, notIndexed })
  }
  // Empty for a kind with nothing to index, which draws no row.
  return indexingCopy(info.ownIndexing, finderFamilyLabel(familyOf(info))).sentence || null
}

const sharingLine = (info: KnowledgeItemInfo): string => {
  const { access } = info
  switch (access.mode) {
    case 'personal':
      return personalReadout(access.shareCount).body
    case 'project':
      return projectReadout(access.projectName).headline
    case 'space':
      return spaceReadout({
        projectName: info.home.projectName,
        spaceName: access.spaceName,
        visibility: access.visibility,
        writeRestricted: access.writeRestricted,
      }).headline
    case 'agent':
      return agentReadout(access.agentName, access.memberUserCount).headline
    case 'shared_to_me':
      return sharedToMeReadout(finderText('theOwner', 'The owner'), access.access).headline
  }
}

type LinkRead = ReturnType<typeof useDocumentPublicLink>

const SharingInfo = ({ info, query }: { info: KnowledgeItemInfo; query?: LinkRead }) => {
  const { t: content } = useTranslation('knowledgeContent')
  if (!query) return <div>{sharingLine(info)}</div>

  const read = query.data
  const link = read?.link
  const opens = publicLinkOpens(read)
  const team = info.access.mode === 'space' && info.access.visibility === 'organization'
  const personal = info.access.mode === 'personal' && info.access.shareCount === 0
  const unavailable = read?.blockedBy || link?.download?.available === false
  // A link restricted to one email address is neither public nor owner-only.
  const audience = opens && team ? content('publicLinks.teamAndLink')
    : opens && personal ? content('publicLinks.youAndLink')
      : personal && link ? null : sharingLine(info)
  return (
    <QueryState className="py-1" errorLabel={content('publicLinks.loadFailed')}
      loadingLabel={content('publicLinks.loadingSharing')}
      query={{ isError: query.isError, isLoading: query.isPending || query.isFetching, refetch: query.refetch }}
      retryLabel={content('publicLinks.retryLink')}>
      {() => <>
        {audience ? <div>{audience}</div> : null}
        {opens && !team && !personal ? <div>{content('publicLinks.alsoPublic')}</div> : null}
        {link ? <div>{content('publicLinks.shared')}</div> : null}
        {link && unavailable ? <div>{content('publicLinks.unavailable')}</div>
          : link?.download?.mode === 'email' ? <div>{content('downloads.email')}</div> : null}
      </>}
    </QueryState>
  )
}

const Row = ({ label, children }: { label: string; children: ReactNode }) => (
  <>
    <dt className="text-[color:var(--tx3)]">{label}</dt>
    <dd className="min-w-0 text-[color:var(--tx)]">{children}</dd>
  </>
)

const InfoBody = ({
  info,
  onBrowseHome,
  onOpenTicket,
  onRetryIndexing,
  link,
}: {
  info: KnowledgeItemInfo
  onBrowseHome?: GetInfoDialogProps['onBrowseHome']
  onOpenTicket?: GetInfoDialogProps['onOpenTicket']
  onRetryIndexing?: () => void
  link?: LinkRead
}) => {
  const { t } = useTranslation('knowledgeFinder')
  const family = familyOf(info)
  const containsLine = contains(info)
  const search = searchLine(info)
  const { taskId } = info
  const { projectId } = info.home
  const resolveActor = useActorNames()
  const sizeSuffix = info.kind === 'folder' || info.kind === 'space'
    ? finderText((info.counts.folders + info.counts.documents + info.counts.files + info.counts.spreadsheets) === 1 ? 'infoItems_one' : 'infoItems_other', ' for {{count}} items', { count: info.counts.folders + info.counts.documents + info.counts.files + info.counts.spreadsheets })
    : ''
  const onDisk = info.storageBytes !== info.sizeBytes
    ? `${bytes(info.storageBytes)}${info.retainedVersions > 0
      ? finderText(info.retainedVersions === 1 ? 'infoEarlierVersions_one' : 'infoEarlierVersions_other', ' including {{count}} earlier versions', { count: info.retainedVersions })
      : ''}`
    : null

  return (
    <div className="grid gap-4">
      {/* The name is the dialog's own h2; a second copy beside the icon would
          be the same word twice in one glance. */}
      <KnowledgeGlyph
        aria-hidden="true"
        className="h-10 w-10"
        icon={knowledgeIconForFamily(family)}
        style={{ color: 'var(--tx3)' }}
      />

      <dl
        className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1.5 text-sm"
        data-testid="get-info-list"
      >
        <Row label={t('infoKind')}>{kindLabel(info)}</Row>
        <Row label={t('infoSize')}>{`${bytes(info.sizeBytes)}${sizeSuffix}`}</Row>
        {onDisk ? <Row label={t('infoOnDisk')}>{onDisk}</Row> : null}
        {containsLine ? <Row label={t('infoContains')}>{containsLine}</Row> : null}
        {info.target === 'page' ? (
          <Row label={t('infoWhere')}>
            <button
              className="text-left text-[color:var(--accent)] hover:underline"
              onClick={() => onBrowseHome?.({
                folderId: info.home.parentPath.at(-1)?.id ?? null,
                spaceId: info.home.spaceId,
              })}
              type="button"
            >
              {[info.home.spaceName, ...info.home.parentPath.map((crumb) => crumb.title)]
                .join(' › ')}
            </button>
          </Row>
        ) : null}
        {taskId && projectId && onOpenTicket ? (
          <Row label={t('infoTicket')}>
            <button
              className="text-left text-[color:var(--accent)] hover:underline"
              onClick={() => onOpenTicket(taskId, projectId)}
              type="button"
            >
              {t('openFolderTicket')}
            </button>
          </Row>
        ) : null}
        <Row label={t('infoCreated')}>
          <span>
            {formatDateTime(info.createdAt)}
            {` ${t('infoBy')} `}
            <ActorName actor={resolveActor('user', info.createdBy)} />
          </span>
        </Row>
        <Row label={t('infoModified')}>{formatDateTime(info.updatedAt)}</Row>
        {search ? (
          <Row label={t('infoSearch')}>
            <span className="flex flex-wrap items-center gap-2">
              {search}
              {onRetryIndexing ? (
                <button
                  className="admin-button admin-button-secondary"
                  onClick={onRetryIndexing}
                  type="button"
                >
                  <span className="text-xs">{t('retry')}</span>
                </button>
              ) : null}
            </span>
          </Row>
        ) : null}
        <Row label={t('infoSharing')}>
          <SharingInfo info={info} query={link} />
        </Row>
      </dl>
    </div>
  )
}

export const GetInfoDialog = ({
  onBrowseHome,
  onClose,
  onOpenTicket,
  onRetryIndexing,
  onSharing,
  open,
  target,
}: GetInfoDialogProps) => {
  const { t } = useTranslation('knowledgeFinder')
  const pageQuery = usePageInfo(target.kind === 'page' && open ? target.pageId : undefined)
  const spaceQuery = useSpaceInfo(target.kind === 'space' && open ? target.spaceId : undefined)
  const link = useDocumentPublicLink(target.kind === 'page' && open && target.sharedByLink ? target.pageId : undefined)
  const query = target.kind === 'page' ? pageQuery : spaceQuery
  const info = query.isPlaceholderData || query.isError ? undefined : query.data
  const unavailable = query.isFetched && !query.isFetching && info === null

  return (
    <Dialog onClose={onClose} open={open} title={info?.title ?? (unavailable ? t('getInfo') : target.title)}>
      <QueryState
        className="py-6"
        errorLabel={t('getInfoLoadError')}
        loadingLabel={t('getInfoLoading')}
        query={{ isError: query.isError || unavailable, isLoading: query.isLoading || query.isPlaceholderData,
          refetch: query.refetch }}
      >
        {() => (info ? (
          <InfoBody
            info={info}
            link={target.kind === 'page' && target.sharedByLink ? link : undefined}
            onBrowseHome={onBrowseHome}
            onOpenTicket={onOpenTicket}
            // Offered only where retrying is a real answer: a pipeline that
            // actually failed. "Not indexed — draft" is not a failure, and a
            // Retry beside it would promise something no retry can do. Nor is it
            // offered to somebody the reindex route would refuse.
            onRetryIndexing={info.canRetryIndexing && indexingCopy(info.ownIndexing).retry
              ? onRetryIndexing : undefined}
          />
        ) : null)}
      </QueryState>

      <div className="flex justify-end gap-2 pt-5">
        {onSharing && info ? (
          <button
            className="admin-button admin-button-secondary"
            onClick={() => onSharing(info)}
            type="button"
          >
            {t('sharingMenu')}
          </button>
        ) : null}
        <button className="admin-button admin-button-primary" onClick={onClose} type="button">
          {t('done')}
        </button>
      </div>
    </Dialog>
  )
}
