import { useParams, useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'

import { MemberGuidancePanel } from '../../components/features/member-rules/MemberGuidancePanel'
import { AgentHoursPanel } from '../../components/features/member-rules/AgentHoursPanel'
import { AllowedAgentsPanel } from '../../components/features/member-rules/AllowedAgentsPanel'
import {
  SupervisedConversationsReader,
  type SupervisedReaderSelection,
} from '../../components/features/supervision/SupervisedConversationsReader'
import { SupervisionPanel } from '../../components/features/supervision/SupervisionPanel'
import { SupervisorAlertKindsSection } from '../../components/features/supervision/SupervisorAlertKindsSection'
import { TabBar } from '../../components/primitives/TabBar'
import { QueryState } from '../../components/shared/QueryState'
import { useUpdatePreferences } from '../../facades/auth/hooks'
import { useSupervisedConversations } from '../../facades/supervision/hooks'
import { usePhoneLayout } from '../../navigation/mobile-shell'
import { useOpenRoute } from '../../navigation/useOpenRoute'
import { useTabParam } from '../../navigation/useTabParam'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { FamilyButton, FamilyCard, FamilyEmptyState, FamilyPage } from '../shell'
import { useAgeBandLabel } from './age-band'
import { ChatHouseRule } from './ChatHouseRule'
import { MemberPicture } from './MemberPicture'
import { FAMILY_PARENTS_ROOT, familyChildChatPath, familyChildMemoriesPath, familyChildPath } from './paths'
import { useFamilyMembers } from './useFamilyMembers'
import './family-parents.css'

const TABS = ['chats', 'rules', 'helpers', 'settings'] as const
type ChildTab = (typeof TABS)[number]

/**
 * One child (`mockups/c-grownups.html`): their chats with helpers, read-only,
 * with what helpers remembered; the house rules (theirs, and the ones for
 * every child); the helpers they may use and their helper hours; and the
 * child's own settings — supervision with the age band, and which alerts this
 * parent gets. Every part is the component Admin › People places, as built;
 * the family's words come from `family-shell`.
 *
 * Wider than a phone the chats and the open chat sit side by side; on a phone
 * a chat (and what helpers remembered) is a screen of its own, so which one is
 * open is always the address (`…/chats/:threadId`, `…/memories`).
 */
export const FamilyChildPage = () => {
  const { t } = useTranslation('family-parents')
  const { me } = useAuthSession()
  const { userId = '', threadId } = useParams()
  const { pathname } = useLocation()
  const phone = usePhoneLayout()
  const openRoute = useOpenRoute()
  const ageLabel = useAgeBandLabel()
  const updatePreferences = useUpdatePreferences()
  const family = useFamilyMembers()
  const [tab, setTab] = useTabParam<ChildTab>('tab', TABS, 'chats')
  const child = family.members.find((member) => member.userId === userId) ?? null
  const conversations = useSupervisedConversations(userId, child?.role === 'child')
  const memories = pathname.endsWith('/memories')
  const selection: SupervisedReaderSelection = threadId ? { kind: 'conversation', threadId }
    : memories ? { kind: 'memories' } : null
  const open = conversations.data?.items.find((item) => item.threadId === threadId) ?? null

  const select = (next: SupervisedReaderSelection) => {
    if (!next) return void openRoute(familyChildPath(userId), { replace: true })
    const path = next.kind === 'memories' ? familyChildMemoriesPath(userId) : familyChildChatPath(userId, next.threadId)
    // Beside the chats a choice swaps what is open; on a phone it pushes a screen.
    void openRoute(path, phone ? undefined : { replace: true })
  }

  if (family.query.isSuccess && !family.supervisionPending && child?.role !== 'child') {
    return (
      <FamilyPage title={t('child.missingTitle')}>
        <FamilyEmptyState
          action={<FamilyButton onClick={() => void openRoute(FAMILY_PARENTS_ROOT)} tone="quiet">{t('backToParents')}</FamilyButton>}
          body={t('child.missing')}
        />
      </FamilyPage>
    )
  }

  const member = child && child.userId ? { userId: child.userId, name: child.name } : null
  const reader = member ? (
    <SupervisedConversationsReader member={member} onSelectionChange={select} selection={selection} />
  ) : null

  // A phone's chat is a pushed screen: the chat alone, under its own title.
  if (phone && selection && member) {
    const title = selection.kind === 'memories' ? t('child.memoriesTitle', { name: member.name })
      : open?.title ?? open?.agents.map((agent) => agent.name).join(', ') ?? t('child.chatTitle')
    return (
      <FamilyPage title={title}>
        <div className="fpar-reader" data-layout="single">{reader}</div>
        {open ? <ChatHouseRule agents={open.agents} member={member} /> : null}
      </FamilyPage>
    )
  }

  return (
    <FamilyPage
      subtitle={child?.ageBand ? t('people.age', { band: ageLabel(child.ageBand) }) : undefined}
      title={child?.name ?? t('loading')}
    >
      <QueryState errorLabel={t('error')} loadingLabel={t('loading')} loadingVariant="detail" query={family.query}>
        {() => child && member ? (
          <div className="fpar-stack" data-testid="fpar-child">
            <div className="fpar-child-head">
              <MemberPicture member={child} size={phone ? 44 : 64} />
              <TabBar ariaLabel={t('child.tabsLabel', { name: child.name })} idPrefix="fpar-child"
                items={TABS.map((value) => ({ label: t(`child.tabs.${value}`), value }))}
                onChange={setTab} value={tab} />
            </div>
            {tab === 'chats' ? (
              <div className="fpar-chats" id="fpar-child-tabpanel-chats" role="tabpanel">
                <div className="fpar-reader" data-layout={phone ? 'single' : 'split'}>{reader}</div>
                {open ? <ChatHouseRule agents={open.agents} member={member} /> : null}
              </div>
            ) : null}
            {tab === 'rules' ? (
              <div id="fpar-child-tabpanel-rules" role="tabpanel"><FamilyCard className="fpar-panels">
                <MemberGuidancePanel member={member} />
              </FamilyCard></div>
            ) : null}
            {tab === 'helpers' ? (
              <div id="fpar-child-tabpanel-helpers" role="tabpanel"><FamilyCard className="fpar-panels">
                <AllowedAgentsPanel member={member} />
                <AgentHoursPanel member={member} />
              </FamilyCard></div>
            ) : null}
            {tab === 'settings' ? (
              <div id="fpar-child-tabpanel-settings" role="tabpanel"><FamilyCard className="fpar-panels">
                <SupervisionPanel name={member.name} userId={member.userId} />
                {me ? <SupervisorAlertKindsSection preferences={me.user.preferences ?? {}}
                  updatePreferences={updatePreferences} /> : null}
              </FamilyCard></div>
            ) : null}
          </div>
        ) : null}
      </QueryState>
    </FamilyPage>
  )
}
