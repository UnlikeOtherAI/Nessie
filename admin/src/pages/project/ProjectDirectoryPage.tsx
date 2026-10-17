import { useOpenRoute } from '../../navigation/useOpenRoute'

import { useTranslation } from 'react-i18next'
import type { ProjectDirectoryDisplayEntry } from '@nessie/schemas'

import { DataTable } from '../../components/shared/DataTable'
import { EmptyState } from '../../components/shared/EmptyState'
import { PageBody, PageFooter } from '../../components/shared/PageBody'
import { PaginationFooter } from '../../components/shared/PaginationFooter'
import { QueryState } from '../../components/shared/QueryState'
import { ProjectLockMarker } from '../../components/shared/RoomVisibilityGlyph'
import { ScreenHeader } from '../../components/shared/ScreenHeader'
import { UserAvatar } from '../../components/shared/UserAvatar'
import { useProjectDirectory } from '../../facades/projects/hooks'
import { useAuthSession } from '../../providers/AuthSessionProvider'

/**
 * Every project in the organisation, reachable from the Projects sidebar
 * ("Browse all projects").
 *
 * A project the viewer is not in shows its name, description and members only
 * — the server sends nothing else for it (`ProjectDirectoryEntrySchema`) — so a
 * person can see it exists and whom to ask to be added. There are no modify
 * controls on this page at all; a project the viewer may open links to itself.
 */
export const ProjectDirectoryPage = () => {
  const { t } = useTranslation('projects')
  const navigate = useOpenRoute()
  const { t: commonT } = useTranslation('common')
  const directoryQuery = useProjectDirectory()

  return (
    <div className="flex h-full min-h-0 flex-col">
      <ScreenHeader
        backLabel={t('directory.back')}
        onBack={() => void navigate('/projects')}
        subtitle={t('directory.subtitle')}
        title={t('directory.title')}
      />
      {directoryQuery.query.data && directoryQuery.query.isError ? (
        <div className="shrink-0 px-4 py-2">
          <QueryState errorLabel={t('directory.error')} loadingLabel={t('directory.loading')} query={directoryQuery.query}>
            {() => null}
          </QueryState>
        </div>
      ) : null}
      <PageBody>
        <QueryState
          errorLabel={t('directory.error')}
          loadingLabel={t('directory.loading')}
          query={{ ...directoryQuery.query, isError: directoryQuery.query.isError && !directoryQuery.query.data }}
        >
          {() => {
            const entries = directoryQuery.items
            return entries.length === 0
              ? <EmptyState>{t('directory.empty')}</EmptyState>
              : (
                <DataTable<ProjectDirectoryDisplayEntry>
                  columns={[{ key: 'project', header: t('directory.title'),
                    render: (entry) => <ProjectDirectoryRow entry={entry} /> }]}
                  expandable={false}
                  label={t('directory.listLabel')}
                  layout="fixed"
                  rows={entries}
                  rowKey={(entry) => entry.id}
                  canOpenRow={(entry) => !('access' in entry) || entry.access === 'full'}
                  onRowClick={(entry) => {
                    if (!('access' in entry) || entry.access === 'full') void navigate(`/projects/${entry.id}`)
                  }}
                  rowActionLabel={(entry) => `${commonT('open')} ${entry.name ?? t('projectSettings.projectNameUnavailable')}`}
                />
              )
          }}
        </QueryState>
      </PageBody>
      <PageFooter><PaginationFooter {...directoryQuery} /></PageFooter>
    </div>
  )
}

const ProjectDirectoryRow = ({ entry }: { entry: ProjectDirectoryDisplayEntry }) => {
  const { t } = useTranslation('projects')
  const { t: common } = useTranslation('common')
  const { token } = useAuthSession()
  const name = entry.name ?? t('projectSettings.projectNameUnavailable')

  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="flex items-center gap-1.5">
          {/* Derived from `visibility`, never a `locked` field on the wire. */}
          <ProjectLockMarker visibility={entry.visibility} />
          <span className="break-words text-sm font-semibold text-[color:var(--tx)]">{name}</span>
        </span>
        {'access' in entry ? <span className="text-xs text-[color:var(--tx3)]">
          {entry.access === 'full'
            ? (entry.viewerIsMember ? t('directory.member') : t('directory.adminAccess'))
            : entry.visibility === 'protected'
              ? t('directory.protected')
              : t('directory.notMember')}
        </span> : null}
      </div>
      {entry.description ? (
        <p className="text-sm text-[color:var(--tx2)]">{entry.description}</p>
      ) : null}
      {'members' in entry ? <div className="flex flex-wrap items-center gap-2"
        aria-label={t('directory.membersOf', { name })}>
        {entry.members.length === 0 ? (
          <span className="text-xs text-[color:var(--tx3)]">{t('directory.noMembers')}</span>
        ) : entry.members.map((member) => (
          <span className="flex items-center gap-1.5 text-xs text-[color:var(--tx2)]" key={member.userId}>
            <UserAvatar
              displayName={member.displayName ?? common('unknownUser')}
              size={20}
              token={token}
              userId={member.userId}
              {...(member.avatarUrl ? { avatarUrl: member.avatarUrl } : {})}
              {...(member.avatarAttachmentId ? { avatarAttachmentId: member.avatarAttachmentId } : {})}
            />
            {member.displayName ?? common('unknownUser')}
          </span>
        ))}
      </div> : null}
    </div>
  )
}
