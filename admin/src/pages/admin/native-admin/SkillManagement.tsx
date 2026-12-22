import type { PlatformSkill, PlatformSkillCategoryRecord } from '@nessie/schemas'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { usePlatformSkillMutation } from '../../../facades/platform-skills/hooks'
import { useAutosave } from '../../../hooks/useAutosave'
import type { AdminItem, AdminPublisher, AdminScreen, FormValues } from '../../../lib/native-admin-presentation'
import { openExternalUrl } from '../../../lib/open-external-url'
import { useSkillImport } from '../../../components/features/platform-skills/useSkillImport'
import type { SkillWorkspace } from '../../../components/features/platform-skills/useSkillWorkspace'
import { AdminContent } from './AdminContent'

type Props = AdminPublisher & AdminScreen & { work: SkillWorkspace }

export function skillSource(t: SkillWorkspace['t'], source?: PlatformSkill['source']): AdminItem[] {
  if (!source) return []
  const items: AdminItem[] = [
    { id: 'source', kind: 'row', label: t('sourceTitle'), detail: [source.repository,
      source.authors.join(', ') + ' · ' + source.license, t('sourceCommit', { commit: source.commit }),
      source.changes].filter(Boolean).join('\n'), run: () => void openExternalUrl(source.repository) },
  ]
  if (source.distribution) {
    const { repository, commit } = source.distribution
    items.push({ id: 'distribution', kind: 'row', label: t('distribution'), detail: repository + ' · ' + commit,
      run: () => void openExternalUrl(repository + '/tree/' + commit) })
  }
  if (source.notices.length) items.push({ id: 'notices', kind: 'row', label: t('licenseNotices'),
    detail: source.notices.join('\n') })
  source.licenseNotices?.forEach((file, index) => items.push({ id: 'licence-' + index, kind: 'row',
    label: file.path, detail: file.body }))
  return items
}

export function SkillImport({ work, ...screen }: Props) {
  const done = () => work.setImportOpen(false)
  const { t, commit, update, preview, pending, error, selected, setSelected, opened, setOpened, view, save }
    = useSkillImport(done)
  const close = () => { if (!pending) done() }
  const items: AdminItem[] = [
    { id: 'commit', kind: 'field', form: 'import', value: commit, limit: 40, label: t('importCommit'),
      required: true, detail: t('importHelp'), disabled: pending, run: values => update(values.commit!) },
  ]
  if (preview) for (const skill of preview.skills) {
    const slug = skill.slug
    const included = selected.includes(slug)
    items.push({ id: 'skill-' + slug, kind: 'row', label: skill.name, detail: skill.description,
      meta: skill.category, run: () => setOpened(skill) })
    if (opened?.slug === slug) items.push(...skillSource(t, opened.source))
    items.push({ id: 'include-' + slug, kind: 'switchRow', label: t('includeSkill'), checked: included,
      run: pending ? undefined : () => setSelected(previous => included
        ? previous.filter(item => item !== slug) : [...previous, slug]) })
  }
  if (error) items.push({ id: 'error', kind: 'notice', tone: 'danger', label: error })
  items.push({ id: 'submit', kind: 'button', label: t(pending ? 'loading' : preview ? 'importDrafts' : 'previewImport'),
    primary: true, disabled: pending || (preview ? !selected.length : !/^[a-f0-9]{40}$/u.test(commit)),
    run: () => void (preview ? save() : view()) },
  { id: 'cancel', kind: 'button', label: t('cancel'), disabled: pending, run: close })
  return <AdminContent {...screen} sheet={{ title: t('importSkills'), items, close }} />
}

export function SkillDetails({ work, ...screen }: Props) {
  const { t, skill, categoriesQuery, saveDetails } = work
  const { t: common } = useTranslation('common')
  const categories = categoriesQuery.items
  const [draft, set] = useState({ name: skill?.name ?? '', description: skill?.description ?? '',
    categoryId: skill?.categoryId ?? categories[0]?.id ?? '', endorsed: skill?.endorsed ?? false })
  const [attempted, attempt] = useState(false)
  const [failure, fail] = useState('')
  const revision = useRef(skill?.revision)
  const valid = (value: typeof draft) => !!(value.name.trim() && value.description.trim() && value.categoryId)
  const autosave = useAutosave<typeof draft>(async input => {
    if (!skill || !valid(input)) return false
    const result = await saveDetails({ ...input, name: input.name.trim(), description: input.description.trim() },
      revision.current)
    revision.current = result.revision
    fail('')
  }, (_, error) => fail(work.message(error)))
  const edit = (patch: Partial<typeof draft>, now = false) => {
    const next = { ...draft, endorsed: false, ...patch }
    set(next)
    if (skill) {
      attempt(true)
      autosave.saveAfterRest(next)
      if (now) autosave.flush()
    }
  }
  const create = async (values: FormValues) => {
    const input = { ...draft, name: values.name!.trim(), description: values.description!.trim() }
    set(input)
    attempt(true)
    if (!valid(input) || skill) return
    try {
      await saveDetails({ name: input.name, description: input.description, categoryId: input.categoryId })
    } catch (error) {
      fail(work.message(error))
    }
  }
  const pending = !skill && work.mutation.isPending
  const close = () => { if (!pending) work.setDetailsOpen(false) }
  const fields = { form: 'details', disabled: pending, required: true,
    run: (values: FormValues) => edit({ name: values.name!, description: values.description! }) }
  const items: AdminItem[] = [
    { ...fields, id: 'name', kind: 'field', label: t('name'), value: draft.name, limit: 120,
      error: attempted && !draft.name.trim() ? common('required') : undefined },
    { ...fields, id: 'description', kind: 'area', label: t('description'), value: draft.description, limit: 600,
      error: attempted && !draft.description.trim() ? common('required') : undefined },
    { id: 'category', kind: 'select', label: t('category'), selected: draft.categoryId, choices: categories.map(
      row => ({ id: row.id, label: row.name, run: () => edit({ categoryId: row.id }, true) })) },
  ]
  if (!draft.categoryId) items.push({ id: 'choose', kind: 'notice', label: t('chooseCategory') })
  if (failure) items.push({ id: 'failed', kind: 'notice', label: failure, tone: 'danger' })
  if (skill) {
    items.push({ id: 'approve', kind: 'switchRow', label: t('endorseSkill'), detail: t('endorsementHelp'),
      checked: draft.endorsed, run: valid(draft) ? () => edit({ endorsed: !draft.endorsed }, true) : undefined })
    if (autosave.state === 'failed') items.push({ id: 'retry', kind: 'button', label: common('retry'), run: autosave.retry })
    else if (autosave.state !== 'idle') items.push({ id: 'state', kind: 'notice',
      label: common(autosave.state === 'saved' ? 'autosave.saved' : 'autosave.saving') })
  } else {
    items.push({ id: 'write', kind: 'submit', form: 'details', primary: true, disabled: pending,
      label: t(pending ? 'creating' : 'writeInstructions'), run: values => void create(values) })
  }
  items.push({ id: 'close', kind: 'button', label: t(skill ? 'close' : 'cancel'), run: close, disabled: pending })
  return <AdminContent {...screen} sheet={{ title: t(skill ? 'details' : 'newSkill'), items, close }} />
}

export function SkillCategories({ work, ...screen }: Props) {
  const { t, categoriesQuery } = work
  const { t: common } = useTranslation('common')
  const [destinations, move] = useState<Record<string, string>>({})
  const [names, setNames] = useState<Record<string, string>>({})
  const [version, advance] = useState(0)
  const [missing, warn] = useState(false)
  const mutation = usePlatformSkillMutation()
  const busy = mutation.isPending
  const path = '/api/v1/agents/platform-skills/categories'
  const categories = categoriesQuery.items
  const close = () => { if (!busy) work.setCategoriesOpen(false) }
  const archive = (row: PlatformSkillCategoryRecord) => {
    const target = destinations[row.id]
    void mutation.mutateAsync({ path: path + '/' + row.id, method: 'patch', result: 'category', body: {
      archive: true, name: row.name, revision: row.revision, ...(target ? { moveToCategoryId: target } : {}),
    } }).catch(() => undefined)
  }
  const renaming = usePlatformSkillMutation()
  const rename = useAutosave<Record<string, { revision: number; name: string }>>(async input => {
    for (const [id, { revision, name }] of Object.entries(input)) {
      if (!name.trim()) continue
      await renaming.mutateAsync({ path: path + '/' + id, method: 'patch', result: 'category',
        body: { archive: false, name: name.trim(), revision } })
    }
  })
  const items: AdminItem[] = []
  if (mutation.isError || rename.state === 'failed') {
    items.push({ id: 'failure', kind: 'notice', tone: 'danger', label: t('categorySaveError') })
    if (rename.state === 'failed') items.push({ id: 'retry', kind: 'button', label: common('retry'), run: rename.retry })
  }
  for (const row of categories) {
    const key = row.id + '-' + row.revision
    const selected = destinations[row.id] ?? ''
    items.push(
      { id: key, form: key, kind: 'field', value: names[key] ?? row.name, limit: 120, label: t('name'), required: true,
        error: names[key] !== undefined && !names[key].trim() ? common('required') : undefined,
        run: values => {
          setNames(current => ({ ...current, [key]: values[key]! }))
          rename.saveAfterRest({ [row.id]: { name: values[key]!, revision: row.revision } })
        } },
      { id: 'move-' + key, kind: 'select', label: t('moveBeforeArchive'), selected: selected || 'none',
        choices: [{ id: 'none', label: t('emptyCategoryOnly'), run: () => move({ ...destinations, [row.id]: '' }) },
          ...categories.filter(other => other.id !== row.id).map(other => ({ id: other.id, label: other.name,
            run: () => move({ ...destinations, [row.id]: other.id }) }))] },
      { id: 'archive-' + key, kind: 'button', danger: true, label: t('archive'), disabled: busy || renaming.isPending,
        run: () => archive(row) })
  }
  const field = 'new-' + version
  const add = async (values: FormValues) => {
    const name = values[field]!.trim()
    warn(!name)
    if (!name || busy) return
    await mutation.mutateAsync({ method: 'post', path, result: 'category', body: { name } })
      .then(() => advance(version + 1), () => undefined)
  }
  items.push({ id: field, form: 'new', kind: 'field', label: t('newCategory'), limit: 120, value: '',
    error: missing ? common('required') : undefined, required: true },
  { id: 'add', form: 'new', kind: 'submit', label: t('addCategory'), primary: true, disabled: busy,
    run: values => void add(values) },
  { id: 'close', kind: 'button', label: t('close'), run: close, disabled: busy })
  return <AdminContent {...screen} sheet={{ title: t('manageCategories'), items, close }} />
}
