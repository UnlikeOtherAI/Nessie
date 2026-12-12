import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { SignatureField } from '@nessie/schemas'

import { useSignatureValues, useUpdateSignatureValues } from '../../../facades/email-signature/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { FieldLabel } from '../../primitives/FieldLabel'
import { FormError } from '../../shared/FormActions'
import { QueryState } from '../../shared/QueryState'

/**
 * The fill-in form the fields define: one input per field, for the person the
 * caller names — yourself on Your settings, the chosen contact person on a
 * mailbox page. Typed fields keep their Save; empty answers simply drop their
 * line from the signature, so nothing here is required.
 */
export const SignatureDetailsForm = ({
  fields,
  userId,
}: {
  fields: SignatureField[]
  userId: string | null
}) => {
  const { t } = useTranslation('emailSignatures')
  const values = useSignatureValues(userId)
  const save = useUpdateSignatureValues(userId)
  const [draft, setDraft] = useState<Record<string, string> | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)

  // Re-seed the draft when another person's values arrive.
  useEffect(() => {
    setDraft(null)
  }, [userId])

  if (fields.length === 0) {
    return <p className="text-sm text-[color:var(--tx3)]">{t('details.noFields')}</p>
  }

  return (
    <QueryState errorLabel={t('details.loadError')} loadingLabel={t('details.loading')} query={values}>
      {() => {
        const stored = values.data?.values ?? {}
        const current = draft ?? stored
        const dirty = fields.some((field) => (current[field.key] ?? '') !== (stored[field.key] ?? ''))
        return (
          <form
            className="grid min-w-0 gap-3"
            onSubmit={(event) => {
              event.preventDefault()
              if (!dirty || save.isPending) return
              const next: Record<string, string> = {}
              for (const field of fields) {
                const value = (current[field.key] ?? '').trim()
                if (value) next[field.key] = value
              }
              setSaveError(null)
              save.mutate(next, {
                onError: (cause) => setSaveError(formErrorMessage(cause, t('details.saveError'))),
                onSuccess: () => setDraft(null),
              })
            }}
          >
            <div className="grid gap-3 sm:grid-cols-2">
              {fields.map((field) => (
                <div className="grid min-w-0 gap-1" key={field.id}>
                  <FieldLabel htmlFor={`signature-value-${field.id}`}>{field.label}</FieldLabel>
                  <input
                    className="admin-input w-full"
                    id={`signature-value-${field.id}`}
                    onChange={(event) =>
                      setDraft({ ...current, [field.key]: event.target.value })}
                    value={current[field.key] ?? ''}
                  />
                </div>
              ))}
            </div>
            <FormError>{saveError}</FormError>
            <div className="flex items-center gap-3">
              <button
                className="admin-button admin-button-primary admin-button-compact"
                disabled={!dirty || save.isPending}
                type="submit"
              >
                {save.isPending ? t('details.saving') : t('details.save')}
              </button>
              {!dirty && save.isSuccess ? (
                <span className="text-xs text-[color:var(--tx3)]">{t('details.saved')}</span>
              ) : null}
            </div>
          </form>
        )
      }}
    </QueryState>
  )
}
