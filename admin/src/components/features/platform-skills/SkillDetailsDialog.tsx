import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { PlatformSkill, PlatformSkillCategoryRecord } from '@nessie/schemas'
import { Dialog } from '../../shared/Dialog'
import { FormField } from '../../shared/FormField'
import { Input, Textarea, Select } from '../../shared/FormControls'
import { FormError } from '../../shared/FormActions'
import { formErrorMessage } from '../../../facades/forms/form-errors'

export type SkillDetailsInput = { name: string; description: string; categoryId: string; endorsed?: boolean }

export const SkillDetailsDialog = ({ skill, categories, onClose, onSave, pending, errorMessage }: {
  skill?: PlatformSkill
  categories: PlatformSkillCategoryRecord[]
  onClose: () => void
  onSave: (input: SkillDetailsInput) => Promise<void>
  pending: boolean
  errorMessage?: (error: unknown) => string
}) => {
  const { t } = useTranslation('platformSkills')
  const [name, setName] = useState(skill?.name ?? '')
  const [description, setDescription] = useState(skill?.description ?? '')
  const [category, setCategory] = useState(skill?.categoryId ?? categories[0]?.id ?? '')
  const [endorsed, setEndorsed] = useState(skill?.endorsed ?? false)
  const [error, setError] = useState('')
  return <Dialog onClose={onClose} open title={t(skill ? 'details' : 'newSkill')}>
    <form className="grid gap-5 p-5" onSubmit={(event) => {
      event.preventDefault()
      setError('')
      void onSave({ name: name.trim(), description: description.trim(), categoryId: category,
        ...(skill ? { endorsed } : {}) })
        .catch((failure) => setError(errorMessage?.(failure) ?? formErrorMessage(failure, t('saveError'))))
    }}>
      <FormField label={t('name')}><Input maxLength={120} onChange={event => {
        setName(event.target.value); setEndorsed(false)
      }}
        required value={name} /></FormField>
      <FormField label={t('description')}><Textarea maxLength={600}
        onChange={event => { setDescription(event.target.value); setEndorsed(false) }}
        required rows={3} value={description} /></FormField>
      <FormField label={t('category')}><Select onChange={event => {
        setCategory(event.target.value); setEndorsed(false)
      }} required
        value={category}>
        <option value="" disabled>{t('chooseCategory')}</option>
        {categories.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </Select></FormField>
      {skill ? <label className="flex min-h-11 items-center gap-3">
        <input checked={endorsed} onChange={event => setEndorsed(event.target.checked)} type="checkbox" />
        {t('endorseSkill')}</label> : null}
      {skill ? <p className="text-sm text-[color:var(--tx2)]">{t('endorsementHelp')}</p> : null}
      <FormError>{error}</FormError>
      <div className="flex justify-end gap-3">
        <button className="admin-button admin-button-secondary" onClick={onClose} type="button">{t('cancel')}</button>
        <button className="admin-button admin-button-primary" disabled={pending} type="submit">
          {t(pending ? 'saving' : skill ? 'saveDetails' : 'writeInstructions')}
        </button>
      </div>
    </form>
  </Dialog>
}
