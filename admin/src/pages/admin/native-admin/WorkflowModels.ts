import { defaultScenarioPlan, type ScenarioModelPlan } from '@nessie/schemas'
import type { TFunction } from 'i18next'
import type { AdminItem } from '../../../lib/native-admin-presentation'
import { pick, textField } from './AdminFields'

const efforts = ['inherit', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const

export function modelPlanFields(t: TFunction<'workflows'>, upstream: { id: string; title: string }[],
  plan: ScenarioModelPlan | undefined, save: (next: ScenarioModelPlan) => void): AdminItem[] {
  if (!plan) return [{ id: 'create-models', kind: 'button', label: t('v2.scenarios'), run: () => {
    const next = defaultScenarioPlan()
    next.scenarios[0]!.name = t('editorV2.scenario')
    save(next)
  } }]
  const items: AdminItem[] = [{ id: 'models', kind: 'row', label: t('v2.scenarios') }]
  const edit = (fn: (next: ScenarioModelPlan) => unknown) => {
    const next = structuredClone(plan)
    fn(next)
    save(next)
  }
  const { scenarios, guardRails: policy } = plan
  scenarios.forEach((scenario, index) => {
    const prefix = 'scenario-' + scenario.id
    const at = (next: ScenarioModelPlan) => next.scenarios[index]!
    items.push(textField(prefix, (index + 1) + ' · ' + t('stepName'), scenario.name,
      name => edit(next => { at(next).name = name })))
    if (!scenario.isDefault) {
      items.push(textField(prefix + '-match', t('editorV2.jmes'), scenario.match ?? '',
        match => edit(next => { at(next).match = match })),
      { id: prefix + '-up', kind: 'button', label: '↑ ' + t('v2.priority'), disabled: !index, run: () =>
        edit(next => next.scenarios.splice(index - 1, 0, ...next.scenarios.splice(index, 1))) },
      { id: prefix + '-remove', kind: 'button', label: t('v2.remove') + ' · ' + scenario.name, danger: true,
        run: () => edit(next => next.scenarios.splice(index, 1)) })
    }
    scenario.participants.forEach((participant, j) => {
      const part = (next: ScenarioModelPlan) => at(next).participants[j]!
      const group = prefix + '-' + scenario.participants.length + '-' + j
      const models = [participant, ...participant.fallbacks]
      models.forEach((model, k) => {
        const id = group + '-' + models.length + '-' + k
        const target = (next: ScenarioModelPlan) => k ? part(next).fallbacks[k - 1]! : part(next)
        items.push(textField(id, t(k ? 'v2.fallback' : 'v2.model'), model.model,
          name => edit(next => { target(next).model = name })),
        pick(id + '-effort', t('v2.effort'), model.effort, efforts.map(value => ({ value, label: t('v2.' + value) })),
          effort => edit(next => { target(next).effort = effort })))
        if (k) items.push({ id: id + '-remove', kind: 'button', danger: true,
          label: t('v2.remove') + ' · ' + t('v2.fallback'), run: () => edit(next => part(next).fallbacks.splice(k - 1, 1)) })
      })
      items.push({ id: group + '-fallback', kind: 'button', label: '+ ' + t('v2.fallback'),
        run: () => edit(next => part(next).fallbacks.push({ model: '', effort: 'inherit' })) })
      if (scenario.participants.length > 1) items.push({ id: group + '-remove', kind: 'button', danger: true,
        label: t('v2.remove') + ' · ' + t('v2.model'), run: () => edit(next => at(next).participants.splice(j, 1)) })
    })
    items.push({ id: prefix + '-add', kind: 'button', label: '+ ' + t('v2.model'),
      run: () => edit(next => at(next).participants.push({ model: '', effort: 'inherit', fallbacks: [] })) })
  })
  items.push({ id: 'add-scenario', kind: 'button', label: '+ ' + t('v2.scenario'),
    run: () => edit(next => next.scenarios.splice(-1, 0, { id: crypto.randomUUID(), name: t('v2.scenario'),
      match: '', participants: [{ model: 'inherit', effort: 'inherit', fallbacks: [] }] })) },
  textField('model-quorum', t('v2.quorum'), String(plan.quorum),
    value => edit(next => { next.quorum = Number(value) })),
  textField('model-min', t('v2.minimum'), String(policy.minParticipants),
    value => edit(next => { next.guardRails.minParticipants = Number(value) })),
  { id: 'model-distinct', kind: 'switchRow', label: t('v2.distinct'), checked: policy.requireDistinctModels,
    run: () => edit(next => { next.guardRails.requireDistinctModels = !policy.requireDistinctModels }) })
  const ids = policy.crossFamilyAgainstStepIds
  for (const { id, title } of upstream) items.push({ id: 'family-' + id, kind: 'switchRow',
    label: title, detail: t('v2.family'), checked: ids.includes(id), run: () => edit(next => {
      next.guardRails.crossFamilyAgainstStepIds = ids.includes(id) ? ids.filter(value => value !== id) : [...ids, id]
    }) })
  items.push(pick('model-policy', t('v2.family'), policy.mode, [
    { value: 'warn', label: t('v2.warn') }, { value: 'block', label: t('v2.block') },
  ] as const, mode => edit(next => { next.guardRails.mode = mode })))
  return items
}
