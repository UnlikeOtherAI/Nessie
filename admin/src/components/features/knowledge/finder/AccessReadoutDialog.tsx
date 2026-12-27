import { QueryState } from '../../../shared/QueryState'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { KnowledgeAccessSummary } from '@nessie/schemas'
import { useProjectMembers, useProjects } from '../../../../facades/projects/hooks'
import { useUsers } from '../../../../facades/users/hooks'
import { useOptionalAuthSession } from '../../../../providers/AuthSessionProvider'
import { Dialog } from '../../../shared/Dialog'
import { SectionLabel } from '../../../primitives/SectionLabel'
import { UserAvatar } from '../../../shared/UserAvatar'
import {
  agentReadout,
  projectReadout,
  sharedToMeReadout,
  spaceReadout,
  type AccessReadout,
} from './sharing-copy'
import { finderText } from './finder-text'
import { userDisplayLabel } from '../../../../lib/user-display-label'
import { DocumentPublicLinkSection, publicLinkOpens, sharedAsWebPage } from '../DocumentPublicLinkSection'
import { useDocumentPublicLink } from '../../../../facades/knowledge/public-links'
import type { ShareSubjectKind } from './sharing-copy'

/**
 * "Who can see this" — the sharing surface for everything a person cannot
 * hand out (menus-and-dialogs.md §4.2–4.5).
 *
 * Project documents are seen by the
 * project's members and by nobody else, a shared folder's audience is its
 * visibility plus whoever was added to it, and a row somebody shared with you
 * is theirs to change. Each of those is a fact about the container, so the
 * honest surface is a report with the container's own doorway in the footer —
 * link-sharing permissions are independently read from the document.
 *
 * The menu's label is the same word ("Sharing…") as the grant surface's, so
 * nobody hunts for a Share that is not there; the *title* is what differs.
 */

// The first 50 people, then a count: a 400-member organisation's list is not
// the answer to "who can see this", and the doorway below it is.
const MEMBER_CAP = 50

type AccessReadoutDialogProps = {
  access: KnowledgeAccessSummary
  onClose: () => void
  /** The container's own edit surface, where the viewer may open one. */
  onOpenAgent?: () => void
  onOpenProjectMembers?: () => void
  onRemoveShare?: () => void
  onSpaceSettings?: () => void
  open: boolean
  pageId?: string
  subjectKind?: ShareSubjectKind
  title?: string
  /** Names the shared folder in the sentence when the summary cannot. */
  projectName?: string | null
}

const PersonRow = ({
  displayName,
  token,
  trailing,
  userId,
}: {
  displayName: string
  token: string | null
  trailing?: ReactNode
  userId: string
}) => (
  <li className="flex items-center gap-2 py-1">
    <UserAvatar displayName={displayName} size={20} token={token} userId={userId} />
    <span className="min-w-0 flex-1 truncate text-sm text-[color:var(--tx)]">{displayName}</span>
    {trailing}
  </li>
)

const ProjectMembers = ({ projectId }: { projectId: string }) => {
  const { t } = useTranslation('knowledgeFinder')
  const session = useOptionalAuthSession()
  const me = session?.me ?? null
  const token = session?.token ?? null
  const query = useProjectMembers(projectId)
  const members = query.data ?? []

  return (
    <QueryState className="py-2" errorLabel={t('accessLoadFailed')} loadingLabel={t('readingMembers')}
      query={query} retryLabel={t('retryAccess')}>
      {() => <>
        <ul className="max-h-56 overflow-y-auto">
          {members.slice(0, MEMBER_CAP).map((member) => (
            <PersonRow
              displayName={member.userId === me?.user.id
                ? t('memberNamedYou', { name: userDisplayLabel(member.displayName) })
                : userDisplayLabel(member.displayName)}
              key={member.userId}
              token={token}
              userId={member.userId}
            />
          ))}
        </ul>
        {members.length > MEMBER_CAP ? (
          <p className="text-xs text-[color:var(--tx3)]">
            {t('andMoreMembers', { count: members.length - MEMBER_CAP })}
          </p>
        ) : null}
      </>}
    </QueryState>
  )
}

const readoutFor = (
  access: KnowledgeAccessSummary,
  sharerName: string,
  projectName: string | null | undefined,
): AccessReadout => {
  switch (access.mode) {
    case 'project':
      return projectReadout(access.projectName)
    case 'space':
      return spaceReadout({
        projectName,
        spaceName: access.spaceName,
        visibility: access.visibility,
        writeRestricted: access.writeRestricted,
      })
    case 'agent':
      return agentReadout(access.agentName, access.memberUserCount)
    case 'shared_to_me':
      return sharedToMeReadout(sharerName, access.access)
    default:
      return {
        body: finderText('accessReadoutDefaultBody', 'Use Sharing to add a person.'),
        headline: finderText('accessReadoutDefaultHeadline', 'Only you can see this.'),
      }
  }
}

export const AccessReadoutDialog = ({
  access,
  onClose,
  onOpenAgent,
  onOpenProjectMembers,
  onRemoveShare,
  onSpaceSettings,
  open,
  pageId,
  projectName,
  subjectKind,
  title,
}: AccessReadoutDialogProps) => {
  const { t } = useTranslation('knowledgeFinder')
  const { t: documentsT } = useTranslation('knowledgeContent')
  const publicLink = useDocumentPublicLink(open ? pageId : undefined)
  // The project's own name, not its documents folder's. A space named after
  // what it holds ("Project Documents") is the wrong noun in a sentence about
  // who can see something, and the menu builds its summary from the space
  // before the click — this is where the real name arrives.
  const projectsQuery = useProjects(open && access.mode === 'project')
  const usersQuery = useUsers(open && access.mode === 'shared_to_me')
  const sharerName = access.mode === 'shared_to_me'
    ? (usersQuery.data ?? []).find((user) => user.id === access.sharedByUserId)?.displayName
      ?? 'The person who shared it'
    : ''
  const namedProject = access.mode === 'project'
    ? (projectsQuery.data ?? []).find((project) => project.id === access.projectId)?.name
    : undefined
  const readout = readoutFor(
    access.mode === 'project' && namedProject
      ? { ...access, projectName: namedProject }
      : access,
    sharerName,
    projectName,
  )
  const publicAudience = publicLink.isSuccess && !publicLink.isFetching && publicLinkOpens(publicLink.data)
  const teamAudience = publicAudience && access.mode === 'space' && access.visibility === 'organization'
  const explanation = pageId && access.mode === 'project' ? documentsT('publicLinks.projectMembersAccess') : readout.body

  const webPage = sharedAsWebPage(subjectKind, title)
  const byLink = open && pageId ? <DocumentPublicLinkSection first={webPage} key={pageId} kind={subjectKind}
    pageId={pageId} read={publicLink} /> : null

  return (
    <Dialog largeClose={Boolean(title)} onClose={onClose} open={open}
      title={title ? documentsT('publicLinks.shareTitle', { title }) : t('whoCanSee')}>
      <div className="grid gap-4">
        {webPage ? byLink : null}
        <div className="grid gap-1.5">
          <p
            className="text-sm font-semibold text-[color:var(--tx)]"
            data-testid="access-readout-headline"
          >
            {teamAudience ? documentsT('publicLinks.teamAndLink') : readout.headline}
          </p>
          {explanation ? (
            <p className="text-sm text-[color:var(--tx2)]">{explanation}</p>
          ) : null}
          {publicAudience && !teamAudience ? (
            <p className="text-sm text-[color:var(--tx2)]">{documentsT('publicLinks.alsoPublic')}</p>
          ) : null}
        </div>

        {access.mode === 'project' ? (
          <div className="grid gap-1.5">
            <SectionLabel size="sm">{t('inProject')}</SectionLabel>
            <ProjectMembers projectId={access.projectId} />
          </div>
        ) : null}

        {access.mode === 'space' ? (
          <div className="grid gap-1.5">
            <SectionLabel size="sm">{t('addedToFolder')}</SectionLabel>
            <p className="text-sm text-[color:var(--tx3)]">
              {access.memberUserCount === 0 && access.memberAgentCount === 0
                ? t('nobodyDirect')
                : [
                    access.memberUserCount > 0
                      ? t(access.memberUserCount === 1 ? 'directPeopleCount_one' : 'directPeopleCount_other', { count: access.memberUserCount })
                      : null,
                    access.memberAgentCount > 0
                      ? t(access.memberAgentCount === 1 ? 'directAgentsCount_one' : 'directAgentsCount_other', { count: access.memberAgentCount })
                      : null,
                  ].filter(Boolean).join(' · ') + '.'}
            </p>
          </div>
        ) : null}
        {webPage ? null : byLink}
      </div>

      <div className="flex flex-wrap justify-end gap-2 pt-5">
        {access.mode === 'project' && onOpenProjectMembers ? (
          <button
            className="admin-button admin-button-secondary"
            onClick={onOpenProjectMembers}
            type="button"
          >
            {t('openProjectMembers')}
          </button>
        ) : null}
        {access.mode === 'agent' && onOpenAgent ? (
          <button className="admin-button admin-button-secondary" onClick={onOpenAgent} type="button">
            {t('openAgent')}
          </button>
        ) : null}
        {(access.mode === 'space' || access.mode === 'agent') && onSpaceSettings ? (
          <button
            className="admin-button admin-button-secondary"
            onClick={onSpaceSettings}
            type="button"
          >
            {t('sharingSettings')}
          </button>
        ) : null}
        {access.mode === 'shared_to_me' && onRemoveShare ? (
          <button className="admin-button admin-button-danger" onClick={onRemoveShare} type="button">
            {t('removeFromShared')}
          </button>
        ) : null}
        <button className="admin-button admin-button-primary" onClick={onClose} type="button">
          {t('done')}
        </button>
      </div>
    </Dialog>
  )
}
