import { useMemo, useState } from 'react'
import { useLocation, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Dialog } from '../../components/shared/Dialog'
import type { AgentRecord } from '../../lib/api-client'
import { usePhoneLayout } from '../../navigation/mobile-shell'
import { usePhoneNavigation } from '../../navigation/PhoneNavigationContext'
import { useOpenRoute } from '../../navigation/useOpenRoute'
import { FamilyButton, FamilyPage } from '../shell'
import { FAMILY_CHAT_ROOT } from '../../navigation/family-paths'
import { FamilyChoices, toggled } from './FamilyChoices'
import { chatsOneToOneOnly, newChatChoices, newChatReturnPath, planNewChat, readNewChatChoice } from './new-chat'
import { useFamilyChatActions } from './useFamilyChatActions'
import { useFamilyChats } from './useFamilyChats'

/**
 * New chat: a dialog over the chat list wider than a phone, its own screen on
 * one. Any family screen opens it at `familyNewChatPath(…)` with people or a
 * helper already chosen (`?person=<user id>`, `?helper=<agent id>`).
 */
export const FamilyNewChatPage = () => {
  const { t } = useTranslation('family-chat')
  const family = useFamilyChats()
  const phoneLayout = usePhoneLayout()
  const navigation = usePhoneNavigation()
  const openRoute = useOpenRoute()
  const actions = useFamilyChatActions()
  const [search] = useSearchParams()
  const { state } = useLocation()
  const arrived = useMemo(() => readNewChatChoice(search), [search])
  const [people, setPeople] = useState<Set<string>>(() => new Set(arrived.userIds))
  const [helpers, setHelpers] = useState<Set<string>>(() => new Set(arrived.agentIds))
  const [name, setName] = useState('')
  const [failed, setFailed] = useState(false)

  const choices = newChatChoices({
    agents: family.agents, meUserId: family.meUserId, parent: family.parent, users: family.users,
  })
  const helpersById = new Map<string, AgentRecord>(choices.helpers.map((agent) => [agent.id, agent]))
  const plan = planNewChat({ agentIds: [...helpers], name, userIds: [...people] },
    (id) => { const agent = helpersById.get(id); return agent ? chatsOneToOneOnly(agent, family) : false })
  const home = family.familyChat?.channel
  // A group chat is made in the family chat's project; a one-to-one chat needs nothing of it.
  const groupHome = home?.projectId ? { projectId: home.projectId, teamId: home.teamId } : null
  const ready = !actions.pending && (plan.kind === 'one-to-one' || (plan.kind === 'group' && groupHome !== null))

  // A phone's New chat is a pushed screen, so Back returns; wider than a phone it
  // is a dialog over the page it was opened from.
  const close = () => (phoneLayout && navigation ? navigation.performBack()
    : openRoute(newChatReturnPath(state) ?? FAMILY_CHAT_ROOT, { replace: true }))
  const start = () => {
    if (!ready) return
    setFailed(false)
    void actions.startChat(plan, groupHome).then((channel) => {
      if (channel) openRoute(`${FAMILY_CHAT_ROOT}/${channel.id}`, { replace: true })
    }, () => setFailed(true))
  }

  const lonely = plan.kind === 'one-to-one-only' ? helpersById.get(plan.agentId) : undefined
  const lonelyName = lonely?.agentKind === 'personal_assistant' ? t('nessie') : lonely?.name
  const body = (
    <div className="family-chat-new">
      {choices.people.length === 0 ? <p className="family-chat-note">{t('new.nobody')}</p> : null}
      <FamilyChoices helpers={choices.helpers} helpersTitle={t('new.helpers')} nessieName={t('nessie')}
        onToggleHelper={(id) => setHelpers((current) => toggled(current, id))}
        onTogglePerson={(id) => setPeople((current) => toggled(current, id))}
        people={choices.people} peopleTitle={t('new.who')} selectedHelpers={helpers} selectedPeople={people}
        token={family.token} />
      {plan.kind === 'group' ? (
        <label className="family-chat-field">
          <span>{t('new.name')} <em>{t('new.nameHint')}</em></span>
          <input maxLength={120} onChange={(event) => setName(event.target.value)}
            placeholder={t('new.namePlaceholder')} value={name} />
        </label>
      ) : null}
      {lonelyName ? <p className="family-chat-note" role="status">{t('new.oneToOneOnly', { name: lonelyName })}</p> : null}
      {failed ? <p className="family-chat-error" role="alert">{t('new.failed')}</p> : null}
    </div>
  )
  const buttons = (
    <div className="family-chat-dialog-actions">
      <FamilyButton onClick={close} tone="quiet">{t('new.cancel')}</FamilyButton>
      <FamilyButton disabled={!ready} onClick={start}>{actions.pending ? t('new.starting') : t('new.start')}</FamilyButton>
    </div>
  )
  if (phoneLayout) {
    return (
      <FamilyPage title={t('new.title')}>
        {body}
        {buttons}
      </FamilyPage>
    )
  }
  return (
    <Dialog footer={buttons} onClose={close} open size="lg" title={t('new.title')}>
      {body}
    </Dialog>
  )
}
