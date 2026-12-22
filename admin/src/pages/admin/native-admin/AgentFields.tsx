import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AGENT_SPEAKING_STYLE_MAX_CHARS, AGENT_SPEAKING_STYLE_PRESETS, FISH_LIVE_VOICES,
  GPT_LIVE_VOICES, GEMINI_LIVE_VOICES } from '@nessie/schemas'
import { useAgentModelFields } from '../../../components/features/agents/page/AgentConfigFields'
import type { AgentConfigForm } from '../../../components/features/agents/page/useAgentConfigForm'
import { CUSTOM_STYLE_VALUE, presetForText, presetTextById } from '../../../components/features/agents/designer/speaking-style'
import { modelOptionUsesExecutor } from '../../../components/features/agents/designer/model-options'
import { pickerRows, pickerRowDetail, pickerRowTitle, pickerValueLabel, filterPickerRows }
  from '../../../components/features/agents/designer/model-picker-rows'
import { selectedCapability } from '../../../components/features/agents/setup/capability-options'
import { estimateLine } from '../../../components/features/model-tiers/estimate-copy'
import { offerRunsOn } from '../../../components/features/model-tiers/tier-options'
import { runsOnLine, residencyName } from '../../../components/features/model-tiers/tier-copy'
import { thinkingView, thinkingHint } from '../../../components/features/model-tiers/thinking-options'
import { useCurrentOrganization } from '../../../facades/organization/hooks'
import { useIsSuperAdmin } from '../../../components/shared/SuperAdminGate'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import type { AdminItem, AdminSheet } from '../../../lib/native-admin-presentation'
import { pick, textField } from './AdminFields'

export function useAgentText(form: AgentConfigForm, readOnly = false,
  locked: { instructions?: boolean; style?: boolean } = {}) {
  const { t } = useTranslation('agentPage')
  const { t: agents } = useTranslation('agents')
  const { t: setup } = useTranslation('agentSetup')
  const [version, advance] = useState(0)
  const [more, expand] = useState(false)
  const { state, edit } = form
  const identity = [
    textField('name', t('config.name'), state.name, next => edit.name(next, form.isEdit), { disabled: readOnly, required: true,
      placeholder: t('config.namePlaceholder'), error: form.isEdit && !state.name.trim() ? t('config.nameRequired') : undefined }),
    textField('role', t('config.role'), state.role, next => edit.role(next, form.isEdit),
      { disabled: readOnly, placeholder: t('config.rolePlaceholder') }),
  ]
  const behaviour: AdminItem[] = [
    textField('instructions', t('config.instructions'), state.systemPrompt, edit.systemPrompt, { kind: 'area',
      detail: t('config.instructionsHelp'), placeholder: t('config.instructionsPlaceholder'),
      disabled: readOnly || locked.instructions }),
    { id: 'more-behaviour', kind: 'button', label: setup('advancedForm.more'), run: () => expand(!more) },
  ]
  if (more) {
    const options = [{ value: CUSTOM_STYLE_VALUE,
      label: agents(state.speakingStyle.trim() ? 'designer.speech.custom' : 'designer.speech.none') },
    ...AGENT_SPEAKING_STYLE_PRESETS.map(preset => ({ value: preset.id, label: preset.label }))]
    if (!readOnly && !locked.style) behaviour.push(pick('style', agents('designer.speech.styleLabel'),
      presetForText(state.speakingStyle), options, value => {
        const text = presetTextById(value)
        if (text === null) return
        advance(old => old + 1)
        edit.speakingStyle(text)
        edit.commitText()
      }))
    behaviour.push(textField('manner-' + version, agents('designer.speech.ariaLabel'), state.speakingStyle,
      edit.speakingStyle, { disabled: readOnly || locked.style, kind: 'area', limit: AGENT_SPEAKING_STYLE_MAX_CHARS,
        detail: agents('designer.speech.description'), placeholder: agents('designer.speech.placeholder') }))
  }
  return { identity, behaviour }
}

export function useAgentModel(form: AgentConfigForm, readOnly = false) {
  const { t, personalPlan, ownModel, efforts } = useAgentModelFields(form)
  const { t: setup, i18n } = useTranslation('agentSetup')
  const { t: agents } = useTranslation('agents')
  const { t: tiers } = useTranslation('modelTiers')
  const { t: common } = useTranslation('common')
  const { t: connections } = useTranslation('settingsConnections')
  const open = useOpenRoute()
  const organization = useCurrentOrganization()
  const superAdmin = useIsSuperAdmin()
  const [choosing, choose] = useState(false)
  const [advanced, expand] = useState(false)
  const [search, filter] = useState('')
  const { tierResidency, selectedModel: selected, state, edit, thinkingLevel, capabilityChoices } = form
  const items: AdminItem[] = []
  const attention: AdminItem[] = []
  const current = selectedCapability(capabilityChoices, selected)
  const loading = form.modelsLoading || !form.modelLadderSettled
  const canChoose = !readOnly || form.modelOnly
  if (loading) items.push({ id: 'waiting-models', kind: 'loading', label: setup('capability.loading') })
  else if (!readOnly && capabilityChoices.length) {
    items.push({ id: 'levels', kind: 'row', label: setup('capability.title') })
    for (const choice of capabilityChoices) {
      const option = choice.option
      const detail = [option.description,
        estimateLine(choice.offer.estimate, form.referenceCredits, setup, i18n.language),
        runsOnLine(offerRunsOn(choice.offer), tierResidency, tiers), choice.restricted].filter(Boolean).join('\n')
      items.push({ id: 'level-' + choice.offer.tier, kind: 'row', label: option.displayName, detail,
        meta: current === choice ? '✓' : undefined, run: choice.restricted || option.selectionDisabled || current === choice
          ? undefined : () => form.onModelSelect(option) })
    }
  } else if (form.noTierOffered) items.push({ id: 'none', kind: 'notice', tone: 'warning',
    label: tierResidency ? tiers('picker.noneAvailableIn', { residency: residencyName(tierResidency, tiers) })
      : tiers('picker.noneAvailable') })
  if (form.modelOptionsError && !personalPlan) items.push({ id: 'models-error', kind: 'notice', tone: 'danger',
    label: form.modelOptionsError })
  if (form.keptLevelNotice) items.push({ id: 'kept', kind: 'notice', label: form.keptLevelNotice })
  if (form.onlyAdminLevels) items.push({ id: 'admins', kind: 'notice', label: tiers('levelAccess.allAdmins') })
  if (!loading && !selected && (state.provider || state.model)) {
    const label = state.provider === 'local/ollama' ? connections('localInference.binding.modelUnavailable')
      : personalPlan ? connections('localInference.personalPlanUnavailable') : t('about.modelUnavailable')
    const section = form.isEdit ? attention : items
    section.push({ id: 'unavailable', kind: 'notice', tone: 'warning', label })
    if (form.isEdit && canChoose) attention.push({ id: 'choose-model', kind: 'row',
      label: t('about.chooseModel'), run: () => choose(true) })
  }
  items.push({ id: 'model', kind: 'row', label: agents('designer.model'),
    detail: selected ? pickerValueLabel(selected) : agents('designer.searchModels'),
    run: !loading && canChoose ? () => choose(true) : undefined })
  if (selected && form.localNeedsReselect) items.push({ id: 'reselect-help', kind: 'notice', tone: 'warning',
    label: agents('designer.localReselect') }, { id: 'reselect', kind: 'button',
    label: agents('designer.localReselectAction'), disabled: !canChoose || !!selected.selectionDisabled,
    run: () => form.onModelSelect(selected) })
  if (thinkingLevel && !readOnly) {
    const view = thinkingView(thinkingLevel, state.thinking)
    items.push(pick('thinking', agents('thinking.label'), view.value, view.options.filter(option => !option.disabled)
      .map(({ value }) => ({ value, label: agents('thinking.' + value + '.name') })), edit.thinking),
    { id: 'thinking-hint', kind: 'notice', label: thinkingHint(thinkingLevel, view, agents, tiers) })
  }
  items.push({ id: 'more-model', kind: 'button', label: setup('advancedForm.more'), run: () => expand(!advanced) })
  if (advanced) {
    if (ownModel) {
      const choices = efforts.filter(e => !(personalPlan && e.value === 'none'))
        .map(e => ({ value: e.value, label: e.label + ' · ' + e.hint }))
      if (readOnly) items.push({ id: 'effort', kind: 'row', label: t('config.effort'),
        detail: efforts.find(e => e.value === state.effort)?.label })
      else items.push(pick('effort', t('config.effort'), state.effort, choices, edit.effort))
      if (personalPlan && state.effort === 'none') items.push({ id: 'personal-effort', kind: 'notice',
        tone: 'danger', label: t('config.personalEffortRequired') })
    }
    const strategy = [{ value: 'standard', label: t('config.contextStandard') },
      { value: 'agent_managed', label: t('config.contextManaged') }] as const
    const voice = agents('designer.speech.voice')
    const fallback = agents('designer.speech.deploymentDefault')
    if (readOnly) items.push({ id: 'context', kind: 'row', label: t('config.contextStrategy'),
      detail: strategy.find(option => option.value === state.contextStrategy)?.label },
    { id: 'voice', kind: 'row', label: voice, detail: state.voiceName || fallback })
    else items.push(pick('context', t('config.contextStrategy'), state.contextStrategy, strategy, edit.contextStrategy),
      pick('voice', voice, state.voiceName, [{ value: '', label: fallback },
        ...FISH_LIVE_VOICES.map(({ name }) => ({ value: name, label: agents('designer.speech.providerFish') + ' · ' + name })),
        ...[...GPT_LIVE_VOICES, ...GEMINI_LIVE_VOICES].map(({ name, description }) =>
          ({ value: name, label: name + ' · ' + description }))], edit.voiceName))
  }
  const accounts: AdminItem = { id: 'connected', kind: 'row', label: t('settings.connectedAccounts'),
    run: () => void open('/admin/personal/accounts?tab=ai') }
  if (!personalPlan) items.push(accounts)
  if (organization.data?.administration.status === 'allowed') items.push({ id: 'ai-models', kind: 'row',
    label: t('settings.aiModels'), run: () => void open('/admin/models') })
  if (superAdmin && form.noTierOffered) items.push({ id: 'defaults', kind: 'row', label: setup('capability.setDefaults'),
    run: () => void open('/admin/advanced/models') })
  let sheet: AdminSheet | undefined
  if (choosing && canChoose) {
    const close = () => { choose(false); filter('') }
    const rows = filterPickerRows(pickerRows(form.modelOptions), search)
    const fields: AdminItem[] = [textField('model-search', agents('designer.searchModels'), search, filter)]
    if (!rows.length) fields.push({ id: 'empty-models', kind: 'empty', label: agents('designer.noModelMatches') })
    rows.forEach((row, index) => {
      const { option } = row
      fields.push({ id: 'model-' + index, kind: 'row', label: pickerRowTitle(row),
        detail: [pickerRowDetail(row), option.modelAvailability === 'unverified' && connections('subscription.modelUnverified')]
          .filter(Boolean).join(' · '), meta: option === selected ? '✓' : undefined,
        run: option.selectionDisabled ? undefined : () => { form.onModelSelect(option); close() } })
    })
    fields.push(accounts, { id: 'close', kind: 'button', label: common('close'), run: close })
    sheet = { title: agents('designer.model'), items: fields, close }
  }
  return { attention, items, sheet, advanced, local: selected && modelOptionUsesExecutor(selected) ? selected : null }
}
