import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAgentTelephoneSettings } from '../../../components/features/agents/page/AgentTelephoneVoiceSettings'
import { useIsOrganizationAdmin } from '../../../facades/auth/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import type { AdminItem } from '../../../lib/native-admin-presentation'
import { AdminContent } from './AdminContent'
import { pick } from './AdminFields'
import { useAgentConnections } from './AgentConnections'
import type { AgentView } from './AgentDetail'
import { useAgentModel } from './AgentFields'
import { useAgentInstructions } from './AgentInstructions'
import { AgentLocalModel } from './AgentLocalModel'

export function AgentAbout(props: AgentView) {
  const { builtIn, t, agent } = props
  const admin = useIsOrganizationAdmin()
  if (!builtIn) return <Connected {...props} admin={admin} />
  const intro: AdminItem[] = [{ id: 'built-in', kind: 'notice', label: [t('builtIn.description'),
    agent.dmAddressable && agent.delegationMode === 'act_as_requesting_user' && t('builtIn.homeConversation'),
    agent.agentKind === 'personal_assistant' && t('builtIn.personalAppearance')].filter(Boolean).join(' ') }]
  return <Configuration {...props} admin={admin} intro={intro} footer={[]} />
}

function Connected(props: AgentView & { admin: boolean }) {
  const connections = useAgentConnections(props, props.admin)
  return <Configuration {...props} {...connections} />
}

type ConfigurationProps = AgentView & { admin: boolean; intro: AdminItem[]; footer: AdminItem[] }

function Configuration(props: ConfigurationProps) {
  const { t, frame, form, builtIn, canEdit, intro, agent, admin } = props
  const readOnly = builtIn || !canEdit
  const instructions = useAgentInstructions(props)
  const model = useAgentModel(form, readOnly)
  const { t: connections } = useTranslation('settingsConnections')
  const [confirming, confirm] = useState(false)
  const [busy, wait] = useState(false)
  const [failed, fail] = useState(false)
  const items: AdminItem[] = [...frame.items, ...model.attention, ...intro, ...instructions.items,
    { id: 'capability', kind: 'row', label: t('config.model') }]
  const remove = form.removeComputerModel
  let sheet = instructions.sheet ?? model.sheet
  if (!readOnly && remove) {
    items.push({ id: 'shared', kind: 'row', label: connections('localInference.teamShare.remove'), danger: true,
      detail: connections('localInference.teamShare.warning'), run: () => confirm(true) })
    if (confirming) {
      const close = () => { if (!busy) { confirm(false); fail(false) } }
      const fields: AdminItem[] = [{ id: 'stops', kind: 'notice', tone: 'warning', label: connections('localInference.teamShare.stops') }]
      if (failed) fields.push({ id: 'failed', kind: 'notice', tone: 'danger', label: connections('localInference.teamShare.error') })
      fields.push({ id: 'confirm', kind: 'button', danger: true, primary: true, disabled: busy,
        label: connections('localInference.teamShare.confirm'), run: () => {
          wait(true)
          fail(false)
          void remove().then(() => confirm(false), () => fail(true)).finally(() => wait(false))
        } },
      { id: 'cancel', kind: 'button', disabled: busy, label: connections('localInference.teamShare.cancel'), run: close })
      sheet = { close, title: connections('localInference.teamShare.remove'), items: fields }
    }
  }
  items.push(...model.items)
  const display = { ...props, frame: { ...frame, items, sheet }, local: model.local }
  const voiceReadOnly = readOnly && !(builtIn && agent.agentKind === 'personal_assistant' && admin)
  if (model.advanced) return <Telephone {...display} readOnly={voiceReadOnly} />
  return <Complete {...display} />
}

type Display = ConfigurationProps & Pick<ReturnType<typeof useAgentModel>, 'local'>

function Telephone(props: Display & { readOnly: boolean }) {
  const { t, models, choice, save, options, current, voice, put } = useAgentTelephoneSettings(props.agent.id)
  const items: AdminItem[] = [...props.frame.items, { id: 'telephone', kind: 'row', label: t('settings.telephoneTitle') }]
  if (models.isPending || choice.isPending) items.push({ id: 'phone-loading', kind: 'loading', label: t('settings.telephoneLoading') })
  else if (models.isError || choice.isError) items.push({ id: 'phone-error', kind: 'notice', tone: 'danger',
    label: t('settings.telephoneUnavailable') })
  else if (current) {
    const choices = options.map(option => ({ value: option.provider + '/' + option.model,
      label: (option.provider === 'openai' ? t('settings.telephoneOpenAi') : option.provider) + ' · ' + option.model, option }))
    const key = current.provider + '/' + current.model
    const modelLabel = t('settings.telephoneModel')
    const voiceLabel = t('settings.telephoneVoice')
    if (props.readOnly || save.isPending) items.push({ id: 'phone-model', kind: 'row', label: modelLabel,
      detail: choices.find(row => row.value === key)?.label }, { id: 'phone-voice', kind: 'row', label: voiceLabel, detail: voice ?? undefined })
    else items.push(pick('phone-model', modelLabel, key, choices, value => {
      const model = choices.find(row => row.value === value)?.option
      if (model) put({ enabled: true, provider: model.provider, model: model.model,
        voice: model.voices[0]?.voice ?? null })
    }), pick('phone-voice', voiceLabel, voice ?? '', current.voices.map(row => ({ value: row.voice, label: row.voice })),
      value => put({ enabled: true, provider: current.provider, model: current.model, voice: value })))
  } else items.push({ id: 'no-phone', kind: 'empty', label: t('settings.telephoneNoModel') })
  if (models.data?.unavailable.length) items.push({ id: 'unavailable-phone', kind: 'notice',
    label: t('settings.telephoneOtherProviders', { providers: models.data.unavailable.map(item => item.provider === 'gemini'
      ? 'Gemini' : item.provider === 'inception' ? 'Inception' : item.provider).join(', ') }) })
  if (save.isError) items.push({ id: 'phone-failed', kind: 'notice', tone: 'danger',
    label: formErrorMessage(save.error, t('settings.telephoneSaveFailed')) })
  return <Complete {...props} frame={{ ...props.frame, items }} />
}

function Complete({ frame, form, footer, local }: Display) {
  if (local) return <AgentLocalModel frame={frame} option={local} teamAgent={!form.modelOnly && form.state.visibility === 'team'}
    onEntered={form.onModelSelect} footer={footer} />
  return <AdminContent {...frame} items={[...frame.items, ...footer]} />
}
