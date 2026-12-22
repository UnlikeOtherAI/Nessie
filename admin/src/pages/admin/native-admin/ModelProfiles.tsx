import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useModelTierPlan } from '../../../facades/inference-models/tiers'
import { useCuratedProfiles, useSaveCuratedProfile } from '../../../facades/inference-profiles/hooks'
import type { AdminItem, AdminPublisher, AdminScreen, FormValues } from '../../../lib/native-admin-presentation'
import { openExternalUrl } from '../../../lib/open-external-url'
import { MODELS_GUIDE_HREF } from '../../../components/features/model-tiers/tier-copy'
import {
  draftOf, emptyDraft, PROFILE_STARTERS, toDraft, toProfileRow, type ProfileEdit, type ProfileModelOption,
} from '../../../components/features/inference-models/home/model-profiles'
import { useProfileEditor, type ProfileEditorTarget } from '../../../components/features/inference-models/home/useProfileEditor'
import { AdminContent, useAdminList } from './AdminContent'

export default function ModelProfiles({ publish }: AdminPublisher) {
  const { t } = useTranslation('aiModels')
  const { t: common } = useTranslation('common')
  const { state } = useAdminList()
  const profiles = useCuratedProfiles(true)
  const plan = useModelTierPlan()
  const save = useSaveCuratedProfile()
  const [editor, edit] = useState<ProfileEditorTarget>()
  const [help, explain] = useState(false)
  const title = t('profiles.title')
  const items: AdminItem[] = []
  const screen = { title, publish, items }
  const loading = state(profiles, t('profiles.loadFailed'))
  if (loading) return <AdminContent {...screen} items={loading} />
  const models = plan.data?.choices ?? []
  const rows = (profiles.data ?? []).map(row => toProfileRow(row, models))
  const create = (starter?: { name: string; guidance: string }) =>
    edit({ draft: emptyDraft(starter), multiStage: false })
  const write = async (draft: ProfileEdit, id?: string) => {
    const profile = id ? profiles.data?.find(row => row.id === id) : undefined
    if (id && !profile) throw new Error(t('profiles.saveFailed'))
    return save.mutateAsync({ ...(profile ? { profile } : {}), draft: toDraft(draft) })
  }
  items.push({ id: 'description', kind: 'row', label: t('profiles.intro') },
    { id: 'new', kind: 'button', label: t('profiles.new'), primary: true, run: () => create() })
  if (rows.length < 5) {
    const starters = PROFILE_STARTERS.map(key => ({ key, name: t(`profiles.starters.${key}`),
      guidance: t(`profiles.starters.${key}Guidance`) })).filter(next => !rows.some(row => row.name === next.name))
    if (starters.length) items.push({ id: 'starters', kind: 'row',
      label: t(rows.length ? 'profiles.startMore' : 'profiles.startFirst') })
    for (const starter of starters) items.push({ id: starter.key, kind: 'row', label: starter.name,
      run: () => create(starter) })
  }
  if (!rows.length) items.push({ id: 'empty', kind: 'empty', label: t('profiles.empty') })
  for (const row of rows) items.push({ id: row.id, kind: 'row', label: row.name, meta: t(`profiles.status.${row.status}`),
    detail: [row.displayName, row.providerDisplayName].filter(Boolean).join(' · '),
    run: () => edit({ draft: draftOf(row), id: row.id, multiStage: row.multiStage }) })
  items.push({ id: 'help', kind: 'button', label: t('help.profiles.what'), run: () => explain(true) })
  if (editor) return <ProfileEditor {...screen} editor={editor} models={models} onSave={write}
    planState={state(plan, t('profiles.loadFailed'), 'plan-')} onClose={() => edit(undefined)} />
  const close = () => explain(false)
  return <AdminContent {...screen} sheet={help ? { title, close, items: [
    { id: 'what', kind: 'row', label: t('help.profiles.what'), detail: t('help.profiles.whatText') },
    { id: 'who', kind: 'row', label: t('help.profiles.whoDecides'), detail: t('help.profiles.whoDecidesText') },
    ...(['offered', 'hidden', 'retired'] as const).map(id => ({ id, kind: 'row' as const,
      label: t(`help.profiles.${id}`), detail: t(`help.profiles.${id}Meaning`) })),
    { id: 'guide', kind: 'button', label: common('helpRail.guide'), run: () => void openExternalUrl(MODELS_GUIDE_HREF) },
    { id: 'close', kind: 'button', label: common('close'), run: close },
  ] } : undefined} />
}

type EditorProps = AdminPublisher & AdminScreen & {
  editor: ProfileEditorTarget
  models: ProfileModelOption[]
  planState: AdminItem[] | null
  onSave: (draft: ProfileEdit, id?: string) => Promise<unknown>
  onClose: () => void
}

function ProfileEditor({ editor, models, onSave, onClose, planState, ...screen }: EditorProps) {
  const { t } = useTranslation('aiModels')
  const { t: common } = useTranslation('common')
  const { draft, change, create, complete, creating, existing, refusal, autosave, reset }
    = useProfileEditor(editor, onClose, onSave)
  const [filter, search] = useState('')
  const close = () => { if (!creating) onClose() }
  const selected = models.find(option => option.model === draft.model && option.provider === draft.provider)
  const name = (option: ProfileModelOption) => option.displayName + ' · ' + option.providerDisplayName
  const prefix = reset + '-'
  const fields = (values: FormValues) => change({
    name: values[prefix + 'name']!, guidance: values[prefix + 'guidance']!, intendedUses: values[prefix + 'intendedUses']!,
    dataHandling: values[prefix + 'dataHandling']!, latencyExpectation: values[prefix + 'latencyExpectation']!,
    limitations: values[prefix + 'limitations']!,
  }, 'rest')
  const field = { kind: 'field' as const, form: 'details', disabled: creating, run: fields }
  const items: AdminItem[] = [
    { ...field, id: prefix + 'name', required: true, limit: 100, label: t('profiles.editor.name'), value: draft.name,
      error: existing && !draft.name.trim() ? t('profiles.editor.nameRequired') : undefined },
  ]
  if (editor.multiStage) items.push({ id: 'fixed', kind: 'row',
    label: selected ? name(selected) : draft.model, detail: t('profiles.editor.multiStage') })
  else if (planState) items.push(...planState)
  else {
    const query = filter.toLocaleLowerCase().trim()
    const choices = models.filter(option => [name(option), option.model, option.provider]
      .some(value => value.toLocaleLowerCase().includes(query)))
    const key = (model: string, provider: string) => JSON.stringify([model, provider])
    const current = key(draft.model, draft.provider)
    items.push({ id: 'query', kind: 'field', form: 'filter', label: t('profiles.editor.chooseModel'),
      detail: t('profiles.editor.modelHelp'), value: filter, run: values => search(values.query!) })
    if (!choices.length) items.push({ id: 'empty', kind: 'empty', label: t('profiles.editor.noModelMatches') })
    else items.push({ id: 'models', kind: 'select', label: t('profiles.editor.model'), selected: current,
      choices: [
        ...(!choices.some(option => key(option.model, option.provider) === current)
          ? [{ id: current, label: draft.model || t('profiles.editor.chooseModel'), run: () => undefined }] : []),
        ...choices.map(option => ({ id: key(option.model, option.provider), label: name(option), run: () => {
          if (!creating) change({ model: option.model, provider: option.provider }, 'now')
        } })),
      ] })
  }
  items.push(
    { ...field, id: prefix + 'guidance', kind: 'area', label: t('profiles.editor.when'),
      detail: t('profiles.editor.whenHelp'), value: draft.guidance },
    { ...field, id: prefix + 'intendedUses', label: t('profiles.editor.goodFor'), value: draft.intendedUses },
    { ...field, id: prefix + 'limitations', label: t('profiles.editor.notFor'), value: draft.limitations },
    { ...field, id: prefix + 'latencyExpectation', label: t('profiles.editor.speed'), value: draft.latencyExpectation,
      placeholder: t('profiles.editor.speedPlaceholder') },
    { ...field, id: prefix + 'dataHandling', label: t('profiles.editor.data'), value: draft.dataHandling,
      placeholder: t('profiles.editor.dataPlaceholder') },
    { id: 'offer', kind: 'switchRow', label: t('profiles.editor.offer'), detail: t('profiles.editor.offerDetail'),
      checked: draft.enabled, run: creating ? undefined : () => change({ enabled: !draft.enabled }, 'now') })
  if (refusal) items.push({ id: 'refusal', kind: 'notice', tone: 'danger', label: refusal })
  if (existing) {
    if (autosave.state === 'failed') items.push({ id: 'retry', kind: 'button', label: common('retry'), run: autosave.retry })
    else if (autosave.state !== 'idle') items.push({ id: 'status', kind: 'notice',
      label: common(autosave.state === 'saved' ? 'autosave.saved' : 'autosave.saving') })
  } else items.push({ id: 'create', kind: 'button', primary: true, disabled: !complete || creating,
    label: t(creating ? 'profiles.editor.creating' : 'profiles.editor.create'), run: create })
  items.push({ id: 'close', kind: 'button', label: common(existing ? 'close' : 'cancel'), disabled: creating, run: close })
  return <AdminContent {...screen} sheet={{ items, close,
    title: t(existing ? 'profiles.editor.editTitle' : 'profiles.editor.newTitle') }} />
}
