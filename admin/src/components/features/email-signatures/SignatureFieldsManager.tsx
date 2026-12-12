import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { signatureFieldKeyFromLabel, type SignatureField } from '@nessie/schemas'

import {
  useCreateSignatureField,
  useDeleteSignatureField,
  useUpdateSignatureField,
} from '../../../facades/email-signature/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { Icon } from '../../primitives/icons'
import { ConfirmDialog } from '../../shared/ConfirmDialog'
import { FormError } from '../../shared/FormActions'
import { SettingsGroup, SettingsRow } from '../../shared/SettingsRows'

const keyChip = (key: string) => (
  <code className="rounded bg-[color:var(--overlay-weak)] px-1.5 py-0.5 text-xs text-[color:var(--tx2)]">
    {`{${key}}`}
  </code>
)

/**
 * The merge fields a signature can carry. Name and address fill themselves;
 * every other field is a question each person answers once, and typing a label
 * here shows the `{KEY}` the template will use as it is typed. Removing a
 * field asks first, because it deletes everyone's stored answer with it.
 */
export const SignatureFieldsManager = ({ fields }: { fields: SignatureField[] }) => {
  const { t } = useTranslation('emailSignatures')
  const [label, setLabel] = useState('')
  const [removing, setRemoving] = useState<SignatureField | null>(null)
  const create = useCreateSignatureField()
  const update = useUpdateSignatureField()
  const remove = useDeleteSignatureField()
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [actionError, setActionError] = useState<string | null>(null)
  const reportError = (cause: unknown) => setActionError(formErrorMessage(cause, t('fields.actionError')))

  const previewKey = signatureFieldKeyFromLabel(label)
  const taken = new Set([...fields.map((field) => field.key), 'FULL_NAME', 'EMAIL'])

  const add = () => {
    const trimmed = label.trim()
    if (!trimmed || create.isPending) return
    setActionError(null)
    create.mutate({ label: trimmed }, { onError: reportError, onSuccess: () => setLabel('') })
  }

  const saveLabel = (field: SignatureField) => {
    const draft = drafts[field.id]?.trim()
    if (draft === undefined) return
    setDrafts(({ [field.id]: _done, ...rest }) => rest)
    if (!draft || draft === field.label) return
    setActionError(null)
    update.mutate({ fieldId: field.id, label: draft }, { onError: reportError })
  }

  return (
    <SettingsGroup description={t('fields.description')} title={t('fields.title')}>
      <SettingsRow description={t('fields.builtin.description')} title={t('fields.builtin.fullName')}>
        {keyChip('FULL_NAME')}
      </SettingsRow>
      <SettingsRow description={t('fields.builtin.emailDescription')} title={t('fields.builtin.email')}>
        {keyChip('EMAIL')}
      </SettingsRow>
      {fields.map((field) => (
        <SettingsRow
          key={field.id}
          title={(
            <input
              aria-label={t('fields.renameLabel', { label: field.label })}
              className="admin-input admin-input-compact max-w-56"
              onBlur={() => saveLabel(field)}
              onChange={(event) => setDrafts((current) => ({ ...current, [field.id]: event.target.value }))}
              onKeyDown={(event) => {
                if (event.key === 'Enter') (event.target as HTMLInputElement).blur()
              }}
              value={drafts[field.id] ?? field.label}
            />
          )}
        >
          <span className="flex items-center gap-2">
            {keyChip(field.key)}
            <button
              aria-label={t('fields.remove', { label: field.label })}
              className="admin-button admin-button-secondary admin-button-compact"
              onClick={() => setRemoving(field)}
              type="button"
            >
              <Icon name="trash" size="sm" />
            </button>
          </span>
        </SettingsRow>
      ))}
      <SettingsRow
        description={
          label.trim() && taken.has(previewKey)
            ? t('fields.keyTaken', { key: `{${previewKey}}` })
            : previewKey
              ? t('fields.addPreview', { key: `{${previewKey}}` })
              : t('fields.addHint')
        }
        title={(
        <input
          aria-label={t('fields.addLabel')}
          className="admin-input admin-input-compact max-w-56"
          onChange={(event) => setLabel(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') add()
          }}
          placeholder={t('fields.addPlaceholder')}
          value={label}
        />
        )}
      >
        <button
          className="admin-button admin-button-primary admin-button-compact"
          disabled={!label.trim() || taken.has(previewKey) || create.isPending}
          onClick={add}
          type="button"
        >
          {t('fields.add')}
        </button>
      </SettingsRow>
      {actionError ? (
        <SettingsRow title={<FormError>{actionError}</FormError>}>{null}</SettingsRow>
      ) : null}

      <ConfirmDialog
        body={removing ? t('fields.removeBody', { key: `{${removing.key}}` }) : undefined}
        cancelLabel={t('fields.removeCancel')}
        confirmLabel={t('fields.removeConfirm')}
        destructive
        onCancel={() => setRemoving(null)}
        onConfirm={() => {
          if (removing) {
            setActionError(null)
            remove.mutate(removing.id, { onError: reportError })
          }
          setRemoving(null)
        }}
        open={removing !== null}
        title={removing ? t('fields.removeTitle', { label: removing.label }) : ''}
      />
    </SettingsGroup>
  )
}
