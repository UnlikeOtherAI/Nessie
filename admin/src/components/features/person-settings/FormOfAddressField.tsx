import { useEffect, useId, useState, type FormEvent } from 'react'
import { FORM_OF_ADDRESS_MAX_LENGTH } from '@nessie/schemas'

import { usePersonSettings, useSetFormOfAddress } from '../../../facades/person-settings/hooks'

export type FormOfAddressLabels = {
  label: string
  /** One sentence on what it does. */
  hint: string
  placeholder: string
  save: string
  saved: string
  saveFailed: string
}

/**
 * What every agent working for the person calls them ("Tom", "Mrs Carter"):
 * one line of their own words, saved with Save or Enter, cleared by saving it
 * empty. The one control, in Settings › Profile and on the family's Me page
 * (docs/standards/person-settings.md).
 */
export const FormOfAddressField = ({ labels }: { labels: FormOfAddressLabels }) => {
  const id = useId()
  const current = usePersonSettings()
  const save = useSetFormOfAddress()
  const stored = current.formOfAddress ?? ''
  const [draft, setDraft] = useState(stored)
  const [savedValue, setSavedValue] = useState<string | null>(null)

  // A value read later (the first load, another device) replaces an untouched draft.
  useEffect(() => { setDraft(stored) }, [stored])

  const changed = draft.trim() !== stored
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!changed || save.isPending) return
    const next = draft.trim()
    save.mutate(next || null, { onSuccess: () => setSavedValue(next) })
  }

  return (
    <form className="form-of-address-field grid gap-2" onSubmit={submit}>
      <label className="form-of-address-label text-sm font-medium text-[color:var(--tx)]" htmlFor={id}>{labels.label}</label>
      <div className="form-of-address-row flex flex-wrap items-center gap-2">
        <input
          aria-describedby={`${id}-hint`}
          autoComplete="nickname"
          className="form-of-address-input admin-input min-w-0 flex-1"
          disabled={current.isLoading}
          id={id}
          maxLength={FORM_OF_ADDRESS_MAX_LENGTH}
          onChange={(event) => { setDraft(event.target.value); setSavedValue(null) }}
          placeholder={labels.placeholder}
          value={draft}
        />
        <button
          className="form-of-address-save admin-button admin-button-primary"
          disabled={!changed || save.isPending || current.isLoading}
          type="submit"
        >
          {labels.save}
        </button>
      </div>
      <p className="form-of-address-hint text-sm text-[color:var(--tx2)]" id={`${id}-hint`}>{labels.hint}</p>
      {savedValue !== null && !changed ? <p className="form-of-address-status text-sm text-[color:var(--tx2)]" role="status">{labels.saved}</p> : null}
      {save.isError ? <p className="text-sm text-[color:var(--danger-text)]" role="alert">{labels.saveFailed}</p> : null}
    </form>
  )
}
