import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { SmsNumber } from '../../../facades/sms/contracts'
import { smsErrorMessage, type SmsErrorDetail } from '../../../facades/sms/error-message'
import { isSmsPrepaidUnavailable } from '../../../facades/sms/errors'
import type { AdminItem, AdminPublisher, AdminScreen } from '../../../lib/native-admin-presentation'
import { useNumberDestination } from '../../../components/features/sms/useNumberDestination'
import { useNumberOwner } from '../../../components/features/sms/useNumberOwner'
import { AdminContent, useAdminList } from './AdminContent'
import { NumberCalls } from './NumberCalls'

export type NumberPage = AdminPublisher & AdminScreen & { number: SmsNumber }

export function useSmsErrors() {
  const { t } = useTranslation('sms')
  return (id: string, error?: string | SmsErrorDetail | null): AdminItem[] => error ? [
    { id, kind: 'notice', tone: 'danger', label: typeof error === 'string' ? error
      : [error.message, error.code && t('errors.codeLabel', { code: error.code })].filter(Boolean).join('\n') },
  ] : []
}

export function NumberRouting({ team, number, ...screen }: NumberPage & { team: boolean }) {
  const { t, textsOnly, agents, candidates, smsAction, voiceAction, choices, personal,
    personalAssistant, chooseSms, chooseVoice } = useNumberDestination(number)
  const { state } = useAdminList()
  const errors = useSmsErrors()
  const owner = useNumberOwner(number)
  const [choosing, setChoosing] = useState(false)
  const [selected, select] = useState<string | null>(null)
  const [filter, search] = useState('')
  const items = [...screen.items]
  let sheet = screen.sheet
  const busy = owner.action.isPending || smsAction.isPending || voiceAction.isPending
  if (number.canManage) {
    items.push({ id: 'owner', kind: 'row', label: t('numberOwner'), detail: owner.label,
      run: busy ? undefined : () => { select(null); search(''); setChoosing(true) } })
    items.push(...errors('owner-error', smsErrorMessage(owner.action.error)))
    if (choosing) {
      const close = () => setChoosing(false)
      const assign = (subject: string | null) => { owner.setOwner(subject); close() }
      const body: AdminItem[] = [{ id: 'current', kind: 'row', label: owner.label }]
      if (owner.locked) {
        body.push({ id: 'locked', kind: 'notice', label: t('numberRemoveOwnerFirst') },
          { id: 'team', kind: 'button', disabled: busy, label: t('numberTeamOwner'), run: () => assign(null) })
      } else {
        const rosterState = state(owner.roster, t('numberOwnerRosterUnavailable'))
        if (rosterState) body.push(...rosterState)
        else {
          const self = owner.meInTeam
          if (self) body.push({ id: 'self', kind: 'button', label: t('numberMyPersonal'),
            disabled: busy, run: () => assign(self.uoaSub) })
          body.push({ id: 'search', kind: 'field', form: 'members', label: t('numberOtherPersonal'),
            placeholder: t('numberSearchTeammate'), value: filter, run: values => { search(values.search ?? ''); select(null) } })
          const term = filter.trim().toLocaleLowerCase()
          const rows = owner.people.filter(person =>
            [person.displayName, person.email].some(text => text?.toLocaleLowerCase().includes(term)))
          rows.forEach((person, index) => body.push({ id: 'person-' + index, kind: 'switchRow',
            label: person.displayName, detail: person.email ?? undefined, checked: selected === person.id,
            run: () => select(person.id === selected ? null : person.id) }))
          const chosen = rows.find(person => person.id === selected)
          body.push({ id: 'assign', kind: 'button', label: t('numberAssignPersonal'), primary: true,
            disabled: busy || !chosen, run: () => { if (chosen) assign(chosen.id) } })
        }
      }
      body.push({ id: 'cancel', kind: 'button', label: t('cancel'), run: close })
      sheet = { title: t('numberOwner'), items: body, close }
    }
  }
  const pending = number.canManage && (state(candidates, t('loadFailed'), 'candidates-') ?? state(agents, t('loadFailed'), 'agents-'))
  if (pending) items.push(...pending)
  else {
    const destination = (voice: boolean) => {
      const id = voice ? 'voice' : 'sms'
      const label = t(voice ? 'voiceDestination' : 'incomingDestination')
      const extra = t(voice ? 'voiceServiceExplanation' : 'incomingVerifiedOnly')
      const offLabel = t(number.smsCapable ? 'voiceTextsOnly' : 'callsOff')
      const disabled = !number.canManage || busy || (voice ? number.voiceCapable === false : !number.routingReady)
      const selectedAgent = voice ? number.voiceAgentId : number.agentId
      const none = personal ? personalAssistant : t('clientsInbox')
      const absent = voice && (!number.voiceAllowed || !selectedAgent && !personal)
      const needsChoice = !voice && personal && !selectedAgent && !number.automaticReplies
      const current = absent ? offLabel : needsChoice ? t('numberChooseTextResponder')
        : choices.find(agent => agent.id === selectedAgent)?.name
          ?? (voice ? number.voiceAgentName : number.agentName) ?? none
      const choose = voice ? chooseVoice : chooseSms
      const options = choices.map((agent, index) => ({ id: 'agent-' + index, label: agent.name, run: () => choose(agent.id) }))
      if (personal || !voice) options.unshift({ id: 'none', label: none, run: () => choose(null) })
      if (voice) options.unshift({ id: textsOnly, label: offLabel, run: () => chooseVoice(textsOnly) })
      items.push({ id, kind: 'row', label, detail: current + '\n' + extra, choices: disabled ? undefined : options })
    }
    if (number.smsCapable) destination(false)
    destination(true)
    items.push(...errors('sms-error', isSmsPrepaidUnavailable(smsAction.error)
      ? t('prepaid.agentBillingUnavailable') : smsErrorMessage(smsAction.error)),
    ...errors('voice-error', smsErrorMessage(voiceAction.error)))
  }
  if (team && number.canManage) return <NumberCalls {...screen} number={number} items={items} sheet={sheet} />
  return <AdminContent {...screen} items={items} sheet={sheet} />
}
