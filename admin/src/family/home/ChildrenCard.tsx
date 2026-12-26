import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { FamButton, FamDisc } from '@nessie/family-ui'

import { useBoardTasks } from '../../facades/boards/hooks'
import { shownAgentName, useFamilyAssistantName } from '../../components/shared/assistant-name'
import { useSupervisedConversations } from '../../facades/supervision/hooks'
import { useOpenRoute } from '../../navigation/useOpenRoute'
import { familyChildPath } from '../../navigation/family-paths'
import { useFamilyMembers, type FamilyMember } from '../parents/useFamilyMembers'
import { serverItems, splitItems } from '../lists/list-model'
import { useFamilyLists } from '../lists/useFamilyLists'
import { familyPerson } from '../shell'
import { HomeCard } from './HomeCard'
import { childChatLine, jobsOf, type Jobs } from './home-model'

/**
 * Each person's jobs for today, from the family's To do list as the Lists
 * section reads it. Null while the list is on its way or where there is none.
 */
const useJobsByPerson = (now: Date): ((userId: string) => Jobs | null) => {
  const lists = useFamilyLists()
  const board = lists.lists.find((list) => list.kind === 'toDo')?.board
  const tasks = useBoardTasks(lists.projectId, board?.id)
  const split = useMemo(
    () => (board && tasks.data ? splitItems(serverItems(tasks.data.tasks, board), new Map()) : null),
    [board, tasks.data],
  )
  return (userId) => (split ? jobsOf(split.open, split.ticked, userId, now) : null)
}

/** One child: their picture, name, today's jobs, one line about today's chats and Read, which opens their page. */
const ChildRow = ({ child, jobs, now }: {
  child: FamilyMember & { userId: string }
  jobs: Jobs | null
  now: Date
}) => {
  const { t, i18n } = useTranslation('family-home')
  const openRoute = useOpenRoute()
  const assistantName = useFamilyAssistantName()
  const conversations = useSupervisedConversations(child.userId)
  const line = conversations.data ? childChatLine(conversations.data.items, now) : null
  const helpers = line ? new Intl.ListFormat(i18n.language, { style: 'long', type: 'conjunction' })
    .format(line.lastWith.map((agent) => shownAgentName(agent, assistantName))) : ''
  const said = conversations.isError ? t('children.failed')
    : conversations.isPending ? ' '
      : !line ? t('children.none')
        : line.today > 0
          ? t('children.today', { count: line.today, helpers })
          : t('children.lastWith', { helpers })
  return (
    <li className="fam-row">
      <FamDisc person={familyPerson({ avatarUrl: child.avatarUrl ?? undefined, colour: child.colour,
        displayName: child.name, userId: child.userId })} size="large" />
      <span className="fam-row-words">
        <span className="fam-row-title">{child.name}</span>
        <span className="fam-row-line fhome-two-lines">{said}</span>
      </span>
      {jobs && jobs.total > 0 ? (
        <span className="fam-section-note" data-testid="fhome-jobs-progress">
          {t('children.jobs', { done: jobs.done, total: jobs.total })}
        </span>
      ) : null}
      <FamButton aria-label={t('children.readNamed', { name: child.name })} data-testid="fhome-child-read"
        onClick={() => void openRoute(familyChildPath(child.userId))} size="compact" tone="quiet">
        {t('children.read')}
      </FamButton>
    </li>
  )
}

/**
 * Children, for parents only: a row per child with how their chats with
 * helpers went today, from the conversations a parent may already read (the
 * Parents section's own reads). With no children, or while the family's
 * people are still being read, the card is not shown.
 */
export const ChildrenCard = ({ now }: { now: Date }) => {
  const { t } = useTranslation('family-home')
  const members = useFamilyMembers()
  const jobsFor = useJobsByPerson(now)
  const children = members.children.flatMap((child) => (child.userId ? [{ ...child, userId: child.userId }] : []))
  // Nothing until the family's people are known: a card that might not exist never flashes up empty.
  const pending = members.query.isPending || members.supervisionPending
  if (!members.query.isError && (pending || children.length === 0)) return null
  return (
    <HomeCard
      action={<span className="fam-section-note">{t('children.onlyParents')}</span>}
      failed={members.query.isError}
      onRetry={() => void members.query.refetch()}
      testId="fhome-children"
      title={t('children.title')}
    >
      <ul className="fam-list">
        {children.map((child) => <ChildRow child={child} jobs={jobsFor(child.userId)} key={child.key} now={now} />)}
      </ul>
    </HomeCard>
  )
}
