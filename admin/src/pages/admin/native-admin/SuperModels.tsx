import { AGENT_MODEL_TIERS, AgentEffortSchema, MODEL_RESIDENCY_SURCHARGE_PERCENT } from '@nessie/schemas'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useModelTierPlan, type ModelTierPlanSettings } from '../../../facades/inference-models/tiers'
import type { AdminItem, AdminPublisher, FormValues } from '../../../lib/native-admin-presentation'
import { openExternalUrl } from '../../../lib/open-external-url'
import { useToolGroupEvaluationWebMcp } from '../../../components/features/inference-models/useToolGroupEvaluationWebMcp'
import { MODELS_GUIDE_HREF, modelTierDescription, modelTierName, residencyName } from '../../../components/features/model-tiers/tier-copy'
import { deepChoices, samePair, withStandard, withTier, type TierDraft } from '../../../components/features/model-tiers/tier-plan-draft'
import { useTierCatalogue } from '../../../components/features/model-tiers/useTierCatalogue'
import { TIER_PLAN_TABS, tierPreview, useTierEditor } from '../../../components/features/model-tiers/useTierEditor'
import { AdminContent, useAdminList } from './AdminContent'
import { TierCatalogue } from './TierCatalogue'

export default function SuperModels({ publish }: AdminPublisher) {
  const { t } = useTranslation('aiModels')
  const settings = useModelTierPlan()
  const { state } = useAdminList()
  useToolGroupEvaluationWebMcp(settings.data !== undefined)
  if (!settings.data) return <AdminContent publish={publish} title={t('plan.title')}
    items={state(settings, t('plan.loadFailed')) ?? []} />
  return <Plan settings={settings.data} publish={publish} />
}

function Plan({ settings, publish }: AdminPublisher & { settings: ModelTierPlanSettings }) {
  const { t, i18n } = useTranslation('aiModels')
  const { t: tiers } = useTranslation('modelTiers')
  const { t: setup } = useTranslation('agentSetup')
  const { t: common } = useTranslation('common')
  const { catalogue, failure, onSave, selectTab, tab } = useTierCatalogue(settings, true)
  const { draft, change, residency, choices, counts, refusal, autosave, reset, problem, fallback, runsOnDefault }
    = useTierEditor(settings, tab, onSave)
  const [help, explain] = useState(false)
  const [selected, edit] = useState<number>()
  const [filter, search] = useState('')
  const title = t('plan.title')
  const items: AdminItem[] = [
    { id: 'tabs', kind: 'tabs', label: t('plan.tabsLabel'), selected: tab,
      choices: TIER_PLAN_TABS.map(id => ({ id, label: id === 'models' ? t('catalogue.title') : residencyName(id, tiers),
        run: () => selectTab(id) })) },
    { id: 'help', kind: 'button', label: common('helpRail.show'), run: () => explain(true) },
  ]
  const close = () => { edit(undefined); explain(false); search('') }
  if (help) {
    const topics = (['what', 'residency', 'effort', 'surcharge'] as const).map(id => ({
      kind: 'row' as const, id, label: t(`help.plan.${id}`),
      detail: t(`help.plan.${id}Text`, { percent: MODEL_RESIDENCY_SURCHARGE_PERCENT.us }),
    }))
    const terms = (['notOffered', 'usedBy', 'regionUnknown', 'test'] as const).map(id => ({
      kind: 'row' as const, id, label: t(id === 'notOffered' ? 'plan.notOffered' : id === 'test'
        ? 'models.table.test' : `catalogue.${id}`), detail: t(`help.plan.${id}Meaning`),
    }))
    return <AdminContent publish={publish} title={title} items={items} sheet={{ title, close, items: [
      ...topics, ...terms,
      { id: 'guide', kind: 'button', label: common('helpRail.guide'), run: () => void openExternalUrl(MODELS_GUIDE_HREF) },
      { id: 'close', kind: 'button', label: common('close'), run: close },
    ] }} />
  }
  if (!residency) return <TierCatalogue publish={publish} title={title} items={items} catalogue={catalogue}
    failure={failure} draft={draft} />

  const status: AdminItem[] = []
  if (autosave.state === 'failed') status.push(
    { id: 'error', kind: 'notice', label: refusal || t('plan.saveFailed'), tone: 'danger' },
    { id: 'retry', kind: 'button', label: common('retry'), run: autosave.retry })
  else if (autosave.state !== 'idle') status.push({ id: 'saving', kind: 'notice',
    label: common(autosave.state === 'saved' ? 'autosave.saved' : 'autosave.saving') })
  items.push({ id: 'place', kind: 'row', label: t(`plan.place.${residency}`, {
    percent: MODEL_RESIDENCY_SURCHARGE_PERCENT[residency],
  }), detail: t('plan.intro') }, ...status)
  if (!settings.saved) items.push({ id: 'default', kind: 'notice', label: t('plan.builtIn') })
  if (!choices) items.push({ id: 'unavailable', kind: 'notice', tone: 'warning', label: [
    t('plan.catalogueUnavailable'), t('plan.catalogueStillWorks'), settings.catalogueError?.message,
  ].filter(Boolean).join(' ') })
  if (!counts[residency]) items.push({ id: 'empty', kind: 'notice', tone: runsOnDefault ? undefined : 'warning',
    label: runsOnDefault && fallback ? t('plan.emptyRunsOnDefault', { model: fallback.model })
      : t('plan.emptyUnavailable', { residency: residencyName(residency, tiers) }) })
  const controls: AdminItem[] = []
  const effortLabel = (effort: string) => effort === 'none' ? 'off' : effort
  for (const [index, entry] of draft.ladders[residency].entries()) {
    const tier = AGENT_MODEL_TIERS[index]
    if (!tier) continue
    const name = modelTierName(tier, tiers)
    const offered = choices?.find(option => samePair(option, entry.pair))
    const preview = tierPreview(settings, residency, tier, entry, t, setup, i18n.language)
    const description = [modelTierDescription(tier, tiers), offered && [
      offered.model, offered.providerDisplayName,
      offered.hostingRegion ? t(`regions.${offered.hostingRegion}`) : t('catalogue.regionUnknown'),
    ].join(' · '), preview, entry.pair && entry.deepEffort === 'max' && t('plan.deepLongNote', { name })]
      .filter(Boolean).join('\n')
    const assigned = offered?.displayName ?? entry.pair?.model ?? t('plan.notOffered')
    items.push({ id: tier, kind: 'row', label: name, meta: assigned, detail: description, run: () => edit(index) })
    if (index !== selected) continue
    const update = (value: TierDraft) => change(withTier(draft, residency, tier, value), true)
    controls.push({ id: 'current', kind: 'row', label: assigned, detail: description }, ...status)
    if (problem) controls.push({ id: 'invalid', kind: 'notice', tone: 'warning',
      label: t(problem === 'rate' ? 'plan.estimates.rateInvalid' : 'plan.estimates.referenceInvalid') })
    if (entry.pair && choices && !offered) controls.push({ id: 'withdrawn', kind: 'notice', tone: 'warning',
      label: t('plan.modelUnavailable', { model: entry.pair.model, name }) })
    if (choices) {
      controls.push({ id: 'filter', kind: 'field', label: t('models.find'), form: 'search', value: filter,
        run: values => search(values.filter!) })
      const matches = choices.filter(option => [option.model, option.displayName, option.providerDisplayName]
        .some(text => text.toLocaleLowerCase().includes(filter.trim().toLocaleLowerCase())))
      const options = matches.map(option => ({
        id: JSON.stringify([option.provider, option.model]), label: option.displayName + ' · ' + option.providerDisplayName,
        run: () => update({ ...entry, pair: { provider: option.provider, model: option.model } }),
      }))
      const current = entry.pair ? JSON.stringify([entry.pair.provider, entry.pair.model]) : 'none'
      if (!options.length) controls.push({ id: 'none', kind: 'empty', label: t('plan.noModelMatches') })
      else controls.push({ id: 'models', kind: 'select', label: t('plan.columns.model'), selected: current,
        choices: options.some(option => option.id === current) ? options
          : [{ id: current, label: entry.pair ? assigned : t('plan.chooseModel'), run: () => undefined }, ...options] })
    }
    if (entry.pair) controls.push(
      { id: 'standard', kind: 'select', selected: entry.effort, label: t('plan.standardFor', { name }),
        choices: AgentEffortSchema.options.map(id => ({ id, label: effortLabel(id),
          run: () => update(withStandard(entry, id)) })) },
      { id: 'deep', kind: 'select', selected: entry.deepEffort ?? 'disabled', label: t('plan.deepFor', { name }),
        choices: [{ id: 'disabled', label: t('plan.deepNotOffered'), run: () => update({ ...entry, deepEffort: null }) },
          ...deepChoices(entry.effort).map(id => ({ id, label: effortLabel(id),
            run: () => update({ ...entry, deepEffort: id }) }))] },
      { id: 'remove', kind: 'button', label: t('plan.removeTier', { name }), danger: true,
        run: () => update({ ...entry, pair: null }) })
  }
  const ref = 'reference-' + reset
  const rate = 'rate-' + reset
  const numbers = (values: FormValues) => change({
    ...draft, referenceCredits: values[ref]!, creditsPerUsd: values[rate]!,
  }, 'rest')
  items.push(
    { id: 'thinking', kind: 'notice', label: t('plan.thinkingNote') },
    { id: 'estimates', kind: 'row', label: t('plan.estimates.title'), detail: t('plan.estimates.intro') },
    { id: ref, form: 'credits', kind: 'field', label: t('plan.estimates.reference'), value: draft.referenceCredits,
      detail: t('plan.estimates.referenceHelp'), error: problem === 'reference' ? t('plan.estimates.referenceInvalid')
        : undefined, run: numbers },
    { id: rate, form: 'credits', kind: 'field', label: t('plan.estimates.rate'), value: draft.creditsPerUsd,
      detail: t('plan.estimates.rateHelp'), placeholder: t('plan.estimates.ratePlaceholder'),
      error: problem === 'rate' ? t('plan.estimates.rateInvalid') : undefined, run: numbers })
  const tier = selected === undefined ? undefined : AGENT_MODEL_TIERS[selected]
  controls.push({ id: 'close', kind: 'button', label: common('close'), run: close })
  return <AdminContent title={title} publish={publish} items={items}
    sheet={tier ? { title: modelTierName(tier, tiers), close, items: controls } : undefined} />
}
