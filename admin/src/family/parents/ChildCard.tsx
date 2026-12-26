import { useTranslation } from 'react-i18next'

import { Icon } from '../../components/primitives/icons'
import { shownAgentName, useFamilyAssistantName } from '../../components/shared/assistant-name'
import { useAlerts } from '../../facades/alerts/hooks'
import { useSupervisedConversations } from '../../facades/supervision/hooks'
import { useOpenRoute } from '../../navigation/useOpenRoute'
import { useAgeBandLabel } from './age-band'
import { MemberPicture } from './MemberPicture'
import { familyChildPath } from '../../navigation/family-paths'
import type { FamilyMember } from './useFamilyMembers'

/** The time for a chat of today, the day for an older one: short enough to stay on the row's one line. */
const chatWhen = (at: Date, language: string | undefined) =>
  new Intl.DateTimeFormat(language, at.toDateString() === new Date().toDateString()
    ? { timeStyle: 'short' } : { day: 'numeric', month: 'short' }).format(at)

/**
 * One child on Parents: picture in their colour, name and age, their newest
 * chat with a helper, and a mark when a parent should look — an alert about
 * them not yet read, or a chat whose latest replies could not be checked
 * ("Not checked", docs/standards/safeguarding-review.md#when-the-check-fails).
 * The whole row opens the child's page.
 */
export const ChildCard = ({ child }: { child: FamilyMember }) => {
  const { t, i18n } = useTranslation('family-parents')
  const openRoute = useOpenRoute()
  const ageLabel = useAgeBandLabel()
  const conversations = useSupervisedConversations(child.userId ?? '', Boolean(child.userId))
  const alerts = useAlerts({ unreadOnly: true })
  const items = conversations.data?.items ?? []
  const newest = items[0] ?? null
  const unchecked = items.some((item) => item.unchecked)
  const alerted = (alerts.data ?? []).some((alert) => alert.kind === 'supervisor_concern'
    && alert.supervisorConcern?.memberUserId === child.userId)
  const assistantName = useFamilyAssistantName()
  const helpers = newest ? newest.agents.map((agent) => shownAgentName(agent, assistantName)).join(', ') : ''
  const when = newest ? chatWhen(new Date(newest.lastMessageAt), i18n.resolvedLanguage) : ''

  return (
    <button className="fam-press fam-row" data-person-colour={child.colour} data-testid="fpar-child-card"
      disabled={!child.userId} onClick={() => child.userId && void openRoute(familyChildPath(child.userId))} type="button">
      <MemberPicture member={child} />
      <span className="fam-row-words">
        <span className="fam-row-title">{child.name}</span>
        <span className="fam-row-line">
          {child.ageBand ? t('people.age', { band: ageLabel(child.ageBand) }) : t('people.ageUnknown')}
        </span>
        <span className="fam-row-line">
          {newest ? t('children.newest', { helpers, when }) : t('children.noChats')}
        </span>
      </span>
      {alerted || unchecked ? (
        <span className="fpar-marks">
          {alerted ? <span className="fpar-tag" data-tone="alert" data-testid="fpar-child-alert">{t('children.alert')}</span> : null}
          {unchecked ? <span className="fpar-tag" data-tone="warn" data-testid="fpar-child-unchecked">{t('children.unchecked')}</span> : null}
        </span>
      ) : null}
      <Icon name="chevronRight" />
    </button>
  )
}
