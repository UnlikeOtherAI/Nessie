import { ApiClientError } from '@nessie/client-core'
import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { PlatformSkill, PlatformSkillCategoryRecord } from '@nessie/schemas'
import { Dialog } from '../../shared/Dialog'
import { FormField } from '../../shared/FormField'
import { Input, Textarea, Select } from '../../shared/FormControls'
import { FormError } from '../../shared/FormActions'
import { SaveStatus } from '../../shared/SaveStatus'
import { SwitchRow } from '../../shared/SwitchRow'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { platformSkillKeys } from '../../../facades/platform-skills/keys'
import { useAutosave } from '../../../hooks/useAutosave'

export type SkillDetailsInput = { name: string; description: string; categoryId: string; endorsed?: boolean }

type SaveDetails = (input: SkillDetailsInput, revision?: number) => Promise<PlatformSkill>

const detailsOf = (skill: PlatformSkill): Required<SkillDetailsInput> => ({
  categoryId: skill.categoryId, description: skill.description, endorsed: skill.endorsed, name: skill.name,
})

/** A new skill: its details, then **Write instructions** makes it and opens its SKILL.md. */
const NewSkillForm = ({ categories, onClose, onSave, pending, errorMessage }: {
  categories: PlatformSkillCategoryRecord[]
  onClose: () => void
  onSave: SaveDetails
  pending: boolean
  errorMessage?: (error: unknown) => string
}) => {
  const { t } = useTranslation('platformSkills')
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [category, setCategory] = useState(categories[0]?.id ?? '')
  const [error, setError] = useState('')
  const [fieldErrors, setFieldErrors] = useState<{ name?: string; description?: string; category?: string }>({})
  const { t: commonT } = useTranslation('common')
  return <form className="grid gap-5 p-5" noValidate onSubmit={(event) => {
    event.preventDefault()
    const nextErrors = {
      name: name.trim() ? undefined : commonT('required'),
      description: description.trim() ? undefined : commonT('required'),
      category: category ? undefined : commonT('required'),
    }
    setFieldErrors(nextErrors)
    if (Object.values(nextErrors).some(Boolean)) return
    setError('')
    void onSave({ name: name.trim(), description: description.trim(), categoryId: category })
      .catch((failure) => setError(errorMessage?.(failure) ?? formErrorMessage(failure, t('saveError'))))
  }}>
    <FormField error={fieldErrors.name} label={t('name')}><Input maxLength={120} onChange={event => { setName(event.target.value); setFieldErrors({}) }}
      value={name} /></FormField>
    <FormField error={fieldErrors.description} label={t('description')}><Textarea maxLength={600}
      onChange={event => {
        setDescription(event.target.value)
        setFieldErrors({})
      }} rows={3} value={description} /></FormField>
    <FormField error={fieldErrors.category} label={t('category')}><Select onChange={event => { setCategory(event.target.value); setFieldErrors({}) }}
      value={category}>
      <option value="" disabled>{t('chooseCategory')}</option>
      {categories.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
    </Select></FormField>
    <FormError>{error}</FormError>
    <div className="flex justify-end gap-3">
      <button className="admin-button admin-button-secondary" onClick={onClose} type="button">{t('cancel')}</button>
      <button className="admin-button admin-button-primary" disabled={pending} type="submit">
        {t(pending ? 'creating' : 'writeInstructions')}
      </button>
    </div>
  </form>
}

/**
 * A skill's details, saved as they change (docs/standards/design-system.md →
 * "Settings save as they change"): the name and description when left, the
 * category when chosen, the approval when its switch is pressed. Editing a
 * detail removes the approval, as the help says, so that write sends it off.
 * Each write carries the revision last read; one somebody else changed
 * meanwhile is refused, read again, and the line says so.
 */
const SkillDetailsEditor = ({ categories, onClose, onSave, skill, errorMessage }: {
  categories: PlatformSkillCategoryRecord[]
  onClose: () => void
  onSave: SaveDetails
  skill: PlatformSkill
  errorMessage?: (error: unknown) => string
}) => {
  const { t } = useTranslation('platformSkills')
  const { t: commonT } = useTranslation('common')
  const queries = useQueryClient()
  const [details, setDetails] = useState(() => detailsOf(skill))
  const [missing, setMissing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const stored = useRef(detailsOf(skill))
  const revision = useRef(skill.revision)
  // A newer revision read from the server — somebody else's, or the one a refusal sent back for — replaces the fields.
  useEffect(() => {
    if (skill.revision <= revision.current) return
    revision.current = skill.revision
    stored.current = detailsOf(skill)
    setDetails(detailsOf(skill))
  }, [skill])
  const autosave = useAutosave<Required<SkillDetailsInput>>(async (input) => {
    const saved = await onSave(input, revision.current)
    revision.current = saved.revision
    stored.current = input
  }, (_input, failure) => {
    const conflict = failure instanceof ApiClientError && failure.status === 409
    setError(conflict ? commonT('autosave.conflict') : errorMessage?.(failure) ?? formErrorMessage(failure, t('saveError')))
    setDetails(stored.current)
    // The live skill is read again, and its newer revision replaces the fields.
    if (conflict) void queries.invalidateQueries({ queryKey: platformSkillKeys.all })
  })

  const commit = (change: Partial<SkillDetailsInput>) => {
    const next = { ...details, ...change }
    if (!next.name.trim() || !next.description.trim()) {
      setMissing(true)
      return
    }
    setMissing(false)
    const edited = next.name.trim() !== stored.current.name || next.description.trim() !== stored.current.description
      || next.categoryId !== stored.current.categoryId
    const input = {
      ...next, description: next.description.trim(), name: next.name.trim(),
      // A changed detail is a new version: the approval goes with it.
      endorsed: edited && change.endorsed === undefined ? false : next.endorsed,
    }
    setDetails(input)
    if (JSON.stringify(input) === JSON.stringify(stored.current) && autosave.state !== 'failed') return
    setError(null)
    autosave.save(input)
  }

  return <div className="grid gap-5 p-5">
    <FormField error={missing && !details.name.trim() ? t('detailRequired') : undefined} label={t('name')}>
      <Input maxLength={120} onBlur={() => commit({})}
        onChange={event => setDetails((current) => ({ ...current, name: event.target.value }))}
        onKeyDown={(event) => { if (event.key === 'Enter') commit({}) }} required value={details.name} />
    </FormField>
    <FormField error={missing && !details.description.trim() ? t('detailRequired') : undefined}
      label={t('description')}>
      <Textarea maxLength={600} onBlur={() => commit({})}
        onChange={event => setDetails((current) => ({ ...current, description: event.target.value }))}
        required rows={3} value={details.description} />
    </FormField>
    <FormField label={t('category')}><Select onChange={event => commit({ categoryId: event.target.value })} required
      value={details.categoryId}>
      <option value="" disabled>{t('chooseCategory')}</option>
      {categories.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
    </Select></FormField>
    <SwitchRow checked={details.endorsed} description={t('endorsementHelp')} label={t('endorseSkill')}
      onChange={(endorsed) => commit({ endorsed })} />
    <SaveStatus error={error} onRetry={autosave.retry} state={autosave.state} />
    <div className="flex justify-end">
      <button className="admin-button admin-button-secondary" onClick={onClose} type="button">{t('close')}</button>
    </div>
  </div>
}

export const SkillDetailsDialog = ({ skill, categories, onClose, onSave, pending, errorMessage }: {
  skill?: PlatformSkill
  categories: PlatformSkillCategoryRecord[]
  onClose: () => void
  /** Writes the details over `revision`, or makes a new skill; resolves with the skill as stored. */
  onSave: SaveDetails
  pending: boolean
  errorMessage?: (error: unknown) => string
}) => {
  const { t } = useTranslation('platformSkills')
  return <Dialog onClose={onClose} open title={t(skill ? 'details' : 'newSkill')}>
    {skill
      ? <SkillDetailsEditor categories={categories} errorMessage={errorMessage} onClose={onClose} onSave={onSave}
        skill={skill} />
      : <NewSkillForm categories={categories} errorMessage={errorMessage} onClose={onClose} onSave={onSave}
        pending={pending} />}
  </Dialog>
}
