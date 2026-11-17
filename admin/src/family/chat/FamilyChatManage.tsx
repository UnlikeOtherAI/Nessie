import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ConfirmDialog } from '../../components/shared/ConfirmDialog'
import { Dialog } from '../../components/shared/Dialog'
import { useOpenRoute } from '../../navigation/useOpenRoute'
import { FamilyButton } from '../shell'
import type { FamilyChat } from './chat-list'
import { FamilyChoices, toggled } from './FamilyChoices'
import { newChatChoices } from './new-chat'
import { useFamilyChatActions } from './useFamilyChatActions'
import type { FamilyChats } from './useFamilyChats'

export type ManageDialog = 'rename' | 'add' | 'leave'

/**
 * A group chat's three controls, which anyone in it may use: rename it, add
 * people (and, for a parent, helpers), or leave it. The family chat has none
 * of them: everyone is in it, and it is never left or deleted.
 */
export const FamilyChatManage = ({ chat, dialog, family, name, onClose }: {
  chat: FamilyChat
  dialog: ManageDialog | null
  family: FamilyChats
  name: string
  onClose: () => void
}) => {
  const { t } = useTranslation('family-chat')
  const openRoute = useOpenRoute()
  const actions = useFamilyChatActions()
  const [draft, setDraft] = useState(name)
  const [people, setPeople] = useState<Set<string>>(new Set())
  const [helpers, setHelpers] = useState<Set<string>>(new Set())
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (dialog === null) return
    setDraft(chat.channel.topic ?? '')
    setPeople(new Set())
    setHelpers(new Set())
    setFailed(false)
  }, [chat.channel.topic, dialog])

  const attempt = (work: () => Promise<unknown>, after?: () => void) => {
    setFailed(false)
    void work().then(() => { onClose(); after?.() }, () => setFailed(true))
  }
  const channelId = chat.channel.id
  const inChat = new Set([family.meUserId, ...chat.people.map((user) => user.id)])
  const choices = newChatChoices({
    agents: family.agents, meUserId: family.meUserId, parent: family.parent, users: family.users,
  })
  const addablePeople = choices.people.filter((user) => !inChat.has(user.id))
  // A helper joins a room only by a parent's hand (`viewerCanManageAgents`),
  // and only one that can be in a room with others.
  const addableHelpers = chat.channel.viewerCanManageAgents
    ? choices.helpers.filter((agent) => !agent.dmAddressable && !agent.systemManaged
      && !chat.helpers.some((held) => held.id === agent.id))
    : []
  const nobodyToAdd = addablePeople.length + addableHelpers.length === 0
  const error = failed ? <p className="family-chat-error" role="alert">{t('manage.failed')}</p> : null

  return (
    <>
      <Dialog footer={(
        <div className="family-chat-dialog-actions">
          <FamilyButton onClick={onClose} tone="quiet">{t('manage.cancel')}</FamilyButton>
          <FamilyButton disabled={actions.pending || !draft.trim()}
            onClick={() => attempt(() => actions.rename(channelId, draft.trim()))}>{t('manage.save')}</FamilyButton>
        </div>
      )} onClose={onClose} open={dialog === 'rename'} size="md" title={t('manage.renameTitle')}>
        <label className="family-chat-field">
          <span>{t('manage.nameLabel')}</span>
          <input maxLength={120} onChange={(event) => setDraft(event.target.value)} placeholder={name} value={draft} />
        </label>
        {error}
      </Dialog>

      <Dialog footer={(
        <div className="family-chat-dialog-actions">
          <FamilyButton onClick={onClose} tone="quiet">{t('manage.cancel')}</FamilyButton>
          {nobodyToAdd ? null : (
            <FamilyButton disabled={actions.pending || people.size + helpers.size === 0}
              onClick={() => attempt(() => actions.addToChat(channelId, {
                agentIds: [...helpers], userIds: [...people],
              }))}>
              {t('manage.add')}
            </FamilyButton>
          )}
        </div>
      )} onClose={onClose} open={dialog === 'add'} title={t('manage.addTitle')}>
        {nobodyToAdd ? <p>{t('manage.nobodyToAdd')}</p> : (
          <FamilyChoices helpers={addableHelpers} helpersTitle={t('new.helpers')} nessieName={t('nessie')}
            onToggleHelper={(id) => setHelpers((current) => toggled(current, id))}
            onTogglePerson={(id) => setPeople((current) => toggled(current, id))}
            people={addablePeople} peopleTitle={t('new.who')} selectedHelpers={helpers} selectedPeople={people}
            token={family.token} />
        )}
        {error}
      </Dialog>

      <ConfirmDialog body={failed ? t('manage.failed') : t('manage.leaveBody')} cancelLabel={t('manage.cancel')}
        confirmLabel={t('manage.leaveConfirm')} destructive onCancel={onClose}
        onConfirm={() => attempt(() => actions.leave(channelId, family.meUserId),
          () => openRoute('/family/chat', { replace: true }))}
        open={dialog === 'leave'} pending={actions.pending} title={t('manage.leaveTitle')} />
    </>
  )
}
